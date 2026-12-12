/**
 * Live, opt-in replay of "replies you owe" against real correspondence.
 *
 * NOT part of `pnpm test`. It reads an installation's email (SELECT only) and makes
 * real Jev and OpenRouter calls with the exact prompts, schemas, questions,
 * and validation that production uses (`lib/email/reply-tracking-policy.ts`).
 * Nothing is written to any database and nothing is recorded in the AI usage
 * ledger.
 *
 *   pnpm eval:reply-tracking                      # last 45 days, $0.50 cap
 *   pnpm eval:reply-tracking --thread <uuid>      # one thread (repeatable)
 *   pnpm eval:reply-tracking --max-usd 1 --days 60 --show-text
 *   pnpm eval:reply-tracking --check-open         # addressee checks on open asks
 *   pnpm eval:reply-tracking --check-choices      # print quantity chosen in proposal replies
 *
 * Each thread is replayed in message order with in-memory state, so a later
 * teammate reply is reconciled against the asks found earlier, exactly as the
 * live pipeline does.
 *
 * DATA HANDLING: correspondence is read into memory and sent only to the two
 * model APIs. Item summaries and quotes print only with `--show-text`. The JSON
 * report written under os.tmpdir() holds ids, scores, kinds, outcomes, and
 * cost; never message text.
 *
 * Connection: set EVAL_DATABASE_URL to a read-only database URL (for example
 * through an SSH tunnel), and pass --no-ssl when the tunnel ends inside the
 * database network.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { TypeSafeClient } from "@typesafe-ai/sdk";
import postgres from "postgres";

import { latestReplyText } from "../lib/email/follow-up-policy";
import {
  buildInboundAskState,
  buildInboundUserContent,
  buildOutboundCommitmentState,
  buildOutboundUserContent,
  inboundAskQuestions,
  inboundQualifiesForReplyTracking,
  buildProposalChoiceContent,
  PROPOSAL_CHOICE_SCHEMA,
  PROPOSAL_CHOICE_SYSTEM_PROMPT,
  qualifyProposalChoice,
  isPrinterAddress,
  type PrinterContactRef,
  addressedOutsideTeam,
  analyzeAddressees,
  askCheckQuestions,
  askIsForTeam,
  buildAskCheckState,
  isInternalAddress,
  INBOUND_SCHEMA,
  INBOUND_SYSTEM_PROMPT,
  looksAutomatedSender,
  outboundCommitmentQuestions,
  OUTBOUND_SCHEMA,
  OUTBOUND_SYSTEM_PROMPT,
  qualifyInboundResult,
  qualifyOutboundResult,
  resolveInboundOwner,
  shouldSkipInboundExtraction,
  shouldSkipOutboundReview,
  type ContextMessage,
  outboundTouchesItem,
  ownerPerspectiveSummary,
  type PromptOpenItem,
  type ReplyItemKind,
  type ReplyTeammate,
} from "../lib/email/reply-tracking-policy";
import type { PartnerPrintOption } from "../lib/budget/print-options";
import { readPrintChoices, rebuildPrintChoices } from "../lib/proposals/print-choice";

/** Flat input-token price for Jev; source of truth: lib/ai/typesafe.ts */
const JEV_INPUT_USD_PER_MTOK = 0.042;

function arg(name: string): string | undefined {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : undefined;
}
function args(name: string): string[] {
  const out: string[] = [];
  process.argv.forEach((value, index) => {
    if (value === name && process.argv[index + 1]) out.push(process.argv[index + 1]);
  });
  return out;
}

const maxUsd = Number(arg("--max-usd") ?? "0.5");
const days = Number(arg("--days") ?? "45");
const threadLimit = Number(arg("--threads") ?? "60");
const model = arg("--model") ?? "openai/gpt-5.4-mini";
const onlyThreads = args("--thread");
const showText = process.argv.includes("--show-text");
const noSsl = process.argv.includes("--no-ssl");

process.loadEnvFile(".env");
const databaseUrl = process.env.EVAL_DATABASE_URL;
if (!databaseUrl) throw new Error("Set EVAL_DATABASE_URL to a read-only database URL.");
if (!process.env.OPENROUTER_API_KEY) throw new Error("OPENROUTER_API_KEY is not set.");

const sql = postgres(databaseUrl.replace(/\?.*$/, ""), {
  ssl: noSsl ? false : { rejectUnauthorized: false },
  max: 1,
  connect_timeout: 20,
});
const jev = process.env.TYPESAFEAI_API_KEY
  ? new TypeSafeClient({
      apiKey: process.env.TYPESAFEAI_API_KEY,
      timeout: 5_000,
      retry: { maxRetries: 0 },
    })
  : null;

let spentUsd = 0;
let modelCalls = 0;
let jevCalls = 0;

class BudgetExceeded extends Error {}

function guardBudget(nextEstimate: number) {
  if (spentUsd + nextEstimate > maxUsd) {
    throw new BudgetExceeded(
      `Stopping: spend would pass $${maxUsd.toFixed(2)} (spent $${spentUsd.toFixed(4)}).`
    );
  }
}

async function judge<Q extends Parameters<TypeSafeClient["systemOne"]>[0]["questions"]>(
  state: unknown,
  questions: Q
) {
  if (!jev) return null;
  guardBudget(0.001);
  try {
    const result = await jev.systemOne({ state: state as never, questions });
    jevCalls += 1;
    spentUsd += (result.usage.input_tokens / 1_000_000) * JEV_INPUT_USD_PER_MTOK;
    return result.answers as unknown as Record<string, { noul: number }>;
  } catch (error) {
    console.error("  Jev failed:", error instanceof Error ? error.message : error);
    return null;
  }
}

async function structured(system: string, user: string, name: string, schema: unknown) {
  guardBudget(0.02);
  const res = await fetch("https://openrouter.ai/api/v1/chat/completions", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENROUTER_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: "system", content: system },
        { role: "user", content: user },
      ],
      response_format: {
        type: "json_schema",
        json_schema: { name, strict: true, schema },
      },
      usage: { include: true },
      provider: {
        data_collection: "deny",
        zdr: process.env.OPENROUTER_ZDR !== "false",
        require_parameters: true,
      },
    }),
  });
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { cost?: number };
    error?: { message?: string };
  };
  if (!res.ok) throw new Error(body.error?.message ?? `OpenRouter ${res.status}`);
  modelCalls += 1;
  spentUsd += body.usage?.cost ?? 0.01;
  return JSON.parse(body.choices?.[0]?.message?.content ?? "{}") as unknown;
}

type Item = PromptOpenItem & {
  ownerId: string | null;
  status: "open" | "done";
  counterparty: string | null;
  canWait: boolean;
  history: string[];
};

type Report = {
  threadId: string;
  messages: Array<{
    messageId: string;
    direction: string;
    skipped?: string;
    jev?: number | null;
    created?: Array<{ kind: ReplyItemKind; ownerReason: string | null }>;
    resolutions?: Array<{ outcome: string }>;
    asksRecipient?: boolean | null;
    proposalResponse?: boolean;
  }>;
  openAtEnd: number;
};

/**
 * `--check-open`: run the addressee rules over asks already open in the
 * database, to calibrate ASK_FOR_TEAM_MIN against items people can judge.
 */
async function checkOpen(
  organizationNames: string[],
  teammates: ReplyTeammate[],
  internalDomains: string[],
  printers: PrinterContactRef[]
) {
  const rows = await sql<{
    id: string; summary: string; evidence: string; owner: string | null;
    from_addr: string | null; to_addrs: string[] | null; cc_addrs: string[] | null; body_text: string | null;
  }[]>`
    select i.id, i.summary, i.evidence, u.name as owner, m.from_addr, m.to_addrs, m.cc_addrs, m.body_text
    from email_reply_items i
    join email_messages m on m.id = i.source_message_id
    left join "user" u on u.id = i.owner_user_id
    where i.status = 'open' and i.kind in ('question', 'request')
    order by i.last_asked_at`;
  for (const row of rows) {
    const text = latestReplyText(row.body_text);
    const view = analyzeAddressees({
      to: row.to_addrs ?? [], cc: row.cc_addrs ?? [], newestText: text, teammates, internalDomains, organizationNames,
    });
    const printer = isPrinterAddress(row.from_addr, printers);
    const outside = printer || addressedOutsideTeam(view);
    const answers = outside
      ? null
      : await judge(
          buildAskCheckState({
            organizationNames,
            teammateNames: teammates.map((member) => member.name),
            from: row.from_addr,
            recipients: view.recipients,
            newestText: text,
            summary: row.summary,
            evidence: row.evidence,
          }),
          askCheckQuestions()
        );
    const probability = answers?.forTeam?.noul ?? null;
    const verdict = printer ? "close (printer)" : outside ? "close (rule)" : askIsForTeam(answers as never) ? "keep" : "close (Jev)";
    const greeted = [
      ...view.greetedTeammates.map((member) => `+${member.name.trim().split(" ")[0]}`),
      ...view.greetedOthers.map((name) => `-${name}`),
    ].join(" ");
    console.log(
      `${verdict.padEnd(15)} jev=${probability === null ? "  - " : probability.toFixed(2)} to-team=${view.teamInTo ? "y" : "n"} greet=[${greeted}] · ${row.owner ?? "no owner"}${showText ? ` · ${row.summary}` : ""}`
    );
  }
}

/**
 * `--check-choices`: read partners' replies to waiting proposals that offered
 * several print quantities, as the follow-through job does, and print the
 * option found. Proposals priced from the project quotation are skipped.
 */
async function checkChoices(teammates: ReplyTeammate[], internalDomains: string[]) {
  const proposals = await sql<{
    id: string; partner: string | null; total_amount: string; currency: string; thread_id: string; sent_at: string;
    print_choices: unknown; lines: { amountCents: number }[] | null; print_options: PartnerPrintOption[] | null;
  }[]>`
    select ps.id, coalesce(ps.partner_name, ps.recipient_name) as partner, ps.total_amount, ps.currency,
      ps.email_thread_id as thread_id, to_char(ps.sent_at, 'YYYY-MM-DD HH24:MI:SS') as sent_at,
      to_jsonb(ps) -> 'print_choices' as print_choices, q.lines, q.print_options
    from proposal_submissions ps
    left join project_partner_quotations q on q.id = ps.partner_quotation_id
    where ps.status = 'sent' and ps.email_thread_id is not null`;
  const team = new Set(teammates.map((member) => member.email.toLowerCase()));
  for (const proposal of proposals) {
    const saved = readPrintChoices(proposal.print_choices);
    const choices = saved.length
      ? saved
      : proposal.lines
        ? rebuildPrintChoices({
            askedCents: Math.round(Number(proposal.total_amount) * 100),
            quotation: { lines: proposal.lines, printOptions: proposal.print_options ?? [] },
            projectBaseCents: 0,
            projectOptions: [],
          }).choices
        : [];
    if (choices.length < 2) {
      console.log(`${proposal.id.slice(0, 8)} skip (no printing options to choose from)`);
      continue;
    }
    const replies = (
      await sql<{ from_addr: string | null; sent_at: string | null; body_text: string | null }[]>`
        select from_addr, to_char(sent_at, 'YYYY-MM-DD') as sent_at, body_text from email_messages
        where thread_id = ${proposal.thread_id} and direction = 'inbound'
          and coalesce(sent_at, created_at) > ${proposal.sent_at}::timestamp
        order by coalesce(sent_at, created_at)`
    )
      .filter(
        (message) =>
          !looksAutomatedSender(message.from_addr) &&
          !isInternalAddress(message.from_addr, internalDomains) &&
          !team.has((message.from_addr ?? "").toLowerCase())
      )
      .slice(-5);
    if (!replies.length) {
      console.log(`${proposal.id.slice(0, 8)} no replies yet`);
      continue;
    }
    const texts = replies.map((message) => latestReplyText(message.body_text));
    const raw = await structured(
      PROPOSAL_CHOICE_SYSTEM_PROMPT,
      buildProposalChoiceContent({
        partner: proposal.partner,
        options: choices.map((choice) => ({
          quantity: choice.quantity,
          label: choice.label,
          price: `${proposal.currency} ${(choice.totalCents / 100).toFixed(2)}`,
        })),
        messages: replies.map((message, index) => ({
          from: message.from_addr,
          sentAt: message.sent_at,
          newestText: texts[index],
        })),
      }),
      "proposal_print_choice",
      PROPOSAL_CHOICE_SCHEMA
    );
    const found = qualifyProposalChoice(raw, { quantities: choices.map((choice) => choice.quantity), texts });
    const answer = raw as { chosenQuantity?: number | null; confidence?: number };
    console.log(
      `${proposal.id.slice(0, 8)} model=${answer.chosenQuantity ?? "none"} (${(answer.confidence ?? 0).toFixed(2)}) kept=${found ? found.quantity : "none"}${showText && found ? ` · “${found.evidence}”` : ""}`
    );
  }
}

async function main() {
  const [workspace] = await sql<{ org_name: string | null; org_aliases: string[] | null; internal_email_domains: string[] | null }[]>`
    select org_name, org_aliases, internal_email_domains from workspace_settings where id = 'workspace'`;
  const organizationNames = [workspace?.org_name, ...(workspace?.org_aliases ?? [])].filter(
    (value): value is string => !!value?.trim()
  );
  const teammates = await sql<ReplyTeammate[]>`
    select id, name, email, role::text as role from "user" where is_active and not is_bot`;
  // Only the configured organization domains: a teammate's public mail domain
  // (for example a free webmail provider) must not hide every outside sender.
  const internalDomains = workspace?.internal_email_domains ?? [];
  const printers = await sql<PrinterContactRef[]>`
    select email, domain from print_contacts where is_active`;
  const nameOf = (id: string | null) => teammates.find((member) => member.id === id)?.name ?? null;
  if (process.argv.includes("--check-choices")) {
    await checkChoices(teammates, internalDomains);
    await sql.end();
    console.log(`\n${modelCalls} model calls · $${spentUsd.toFixed(4)} spent`);
    return;
  }
  if (process.argv.includes("--check-open")) {
    await checkOpen(organizationNames, teammates, internalDomains, printers);
    await sql.end();
    console.log(`\n${jevCalls} Jev calls · $${spentUsd.toFixed(4)} spent`);
    return;
  }

  const threads = onlyThreads.length
    ? await sql<{ id: string; subject: string | null; owner_user_id: string | null; assignee_id: string | null }[]>`
        select id, subject, owner_user_id, assignee_id from email_threads where id in ${sql(onlyThreads)}`
    : await sql<{ id: string; subject: string | null; owner_user_id: string | null; assignee_id: string | null }[]>`
        select t.id, t.subject, t.owner_user_id, t.assignee_id from email_threads t
        where exists (
          select 1 from email_messages m
          where m.thread_id = t.id
            and m.sent_at > (now() at time zone 'utc') - make_interval(days => ${days})
        )
        order by t.last_message_at desc
        limit ${threadLimit}`;

  type MessageRow = {
    id: string;
    thread_id: string;
    direction: "inbound" | "outbound";
    from_addr: string | null;
    to_addrs: string[] | null;
    cc_addrs: string[] | null;
    subject: string | null;
    body_text: string | null;
    attributed_user_id: string | null;
    forwarded_by_user_id: string | null;
    sent_at: string | null;
  };
  type ThreadState = {
    thread: (typeof threads)[number];
    links: { title: string }[];
    proposal: { partner: string | null; sentAt: string } | null;
    earlier: ContextMessage[];
    lastTeammateSenderId: string | null;
    report: Report;
  };
  const reports: Report[] = [];
  const states = new Map<string, ThreadState>();
  const allMessages: MessageRow[] = [];
  for (const thread of threads) {
    const [messages, links, proposals] = await Promise.all([
      sql<MessageRow[]>`
        select id, thread_id, direction::text as direction, from_addr, to_addrs, cc_addrs, subject, body_text,
          attributed_user_id, forwarded_by_user_id, to_char(sent_at, 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as sent_at
        from email_messages where thread_id = ${thread.id}
        order by sent_at asc nulls last, created_at asc`,
      sql<{ title: string }[]>`
        select p.title from email_thread_projects tp join projects p on p.id = tp.project_id
        where tp.thread_id = ${thread.id}`,
      sql<{ partner_name: string | null; recipient_name: string | null; sent_at: string }[]>`
        select partner_name, recipient_name, to_char(sent_at, 'YYYY-MM-DD') as sent_at
        from proposal_submissions where email_thread_id = ${thread.id} and status = 'sent'
        order by sent_at desc limit 1`,
    ]);
    const report: Report = { threadId: thread.id, messages: [], openAtEnd: 0 };
    reports.push(report);
    states.set(thread.id, {
      thread,
      links,
      proposal: proposals[0]
        ? { partner: proposals[0].partner_name ?? proposals[0].recipient_name, sentAt: proposals[0].sent_at }
        : null,
      earlier: [],
      lastTeammateSenderId: null,
      report,
    });
    allMessages.push(...messages);
  }
  allMessages.sort((a, b) => (a.sent_at ?? "").localeCompare(b.sent_at ?? ""));
  const cutoff = Date.now() - days * 86_400_000;
  const items: Array<Item & { threadId: string }> = [];
  const short = (id: string) => id.slice(0, 8);

  try {
    for (const message of allMessages) {
      const state = states.get(message.thread_id)!;
      const { thread, links, report } = state;
      const newestText = latestReplyText(message.body_text);
      const entry: Report["messages"][number] = { messageId: message.id, direction: message.direction };
      report.messages.push(entry);
      const recent = message.sent_at ? Date.parse(message.sent_at) >= cutoff : false;
      const context: ContextMessage = {
        direction: message.direction,
        from: message.from_addr,
        sentAt: message.sent_at,
        newestText,
      };
      const tag = `${message.sent_at?.slice(0, 10) ?? "????"} ${short(thread.id)} ${message.direction.padEnd(8)}`;
      const recipients = [...(message.to_addrs ?? []), ...(message.cc_addrs ?? [])];

      if (!recent) entry.skipped = "older than lookback";
      else if (!newestText.trim()) entry.skipped = "no new text";
      else if (message.forwarded_by_user_id) entry.skipped = "internal forward";
      if (!entry.skipped && message.direction === "inbound") {
        if (looksAutomatedSender(message.from_addr)) entry.skipped = "automated sender";
        else if (isInternalAddress(message.from_addr, internalDomains)) entry.skipped = "internal sender";
        else if (isPrinterAddress(message.from_addr, printers)) entry.skipped = "printer email, tracked in Print";
        else if (
          !inboundQualifiesForReplyTracking({
            projectLinked: links.length > 0,
            recipients,
            teammates,
            threadHasTeammateMessage: state.lastTeammateSenderId !== null,
          })
        )
          entry.skipped = "team not in conversation";
        else if (
          addressedOutsideTeam(
            analyzeAddressees({
              to: message.to_addrs ?? [],
              cc: message.cc_addrs ?? [],
              newestText,
              teammates,
              internalDomains,
              organizationNames,
            })
          )
        )
          entry.skipped = "addressed to someone outside the team";
      }
      if (entry.skipped) {
        if (entry.skipped !== "older than lookback") console.log(`${tag} skip (${entry.skipped})`);
        state.earlier.push(context);
        if (message.direction === "outbound" && message.attributed_user_id)
          state.lastTeammateSenderId = message.attributed_user_id;
        continue;
      }

      if (message.direction === "inbound") {
        const answers = await judge(
          buildInboundAskState({ organizationNames, from: message.from_addr, subject: message.subject, newestText }),
          inboundAskQuestions()
        );
        entry.jev = answers?.asksTeam?.noul ?? null;
        if (shouldSkipInboundExtraction(answers as never)) {
          console.log(`${tag} Jev ${entry.jev?.toFixed(2)} → skip extraction`);
          state.earlier.push(context);
          continue;
        }
        const open = items.filter((item) => item.status === "open" && item.threadId === thread.id);
        const view = analyzeAddressees({
          to: message.to_addrs ?? [],
          cc: message.cc_addrs ?? [],
          newestText,
          teammates,
          internalDomains,
          organizationNames,
        });
        const raw = await structured(
          INBOUND_SYSTEM_PROMPT,
          buildInboundUserContent({
            organizationNames,
            teammates,
            subject: message.subject,
            projectTitles: links.map((link) => link.title),
            openProposal: state.proposal,
            earlierMessages: state.earlier.slice(-3),
            openItems: open,
            message: {
              from: message.from_addr,
              recipients: view.recipients,
              greeting: { teammates: view.greetedTeammates.map((member) => member.name), others: view.greetedOthers },
              sentAt: message.sent_at,
              newestText,
            },
          }),
          "email_reply_items",
          INBOUND_SCHEMA
        );
        const qualified = qualifyInboundResult(raw, { newestText, teammates, openItemIds: open.map((item) => item.id) });
        const keep = await Promise.all(
          qualified.items.map(async (candidate) =>
            askIsForTeam(
              (await judge(
                buildAskCheckState({
                  organizationNames,
                  teammateNames: teammates.map((member) => member.name),
                  from: message.from_addr,
                  recipients: view.recipients,
                  newestText,
                  summary: candidate.summary,
                  evidence: candidate.evidence,
                }),
                askCheckQuestions()
              )) as never
            )
          )
        );
        const result = { ...qualified, items: qualified.items.filter((_, index) => keep[index]) };
        const rawCount = Array.isArray((raw as { items?: unknown[] }).items) ? (raw as { items: unknown[] }).items.length : 0;
        entry.created = [];
        entry.proposalResponse = !!result.proposalResponse;
        console.log(`${tag} Jev ${entry.jev?.toFixed(2) ?? "n/a"} → ${result.items.length}/${rawCount} asks kept${result.proposalResponse ? " · proposal reply" : ""}`);
        if (showText && result.proposalResponse) console.log(`      project update: ${result.proposalResponse}`);
        for (const candidate of result.items) {
          if (candidate.duplicateOfOpenItemId) {
            console.log(`      repeat of ${candidate.duplicateOfOpenItemId}`);
            continue;
          }
          const owner = resolveInboundOwner({
            addressedTo: candidate.addressedTo,
            teammates,
            assigneeId: thread.assignee_id,
            previousSenderId: state.lastTeammateSenderId,
            threadOwnerId: thread.owner_user_id,
          });
          const id = `i${items.length + 1}`;
          items.push({
            id,
            threadId: thread.id,
            kind: candidate.kind,
            summary: ownerPerspectiveSummary(candidate.summary, nameOf(owner?.userId ?? null)),
            evidence: candidate.evidence,
            ownerName: nameOf(owner?.userId ?? null),
            ownerId: owner?.userId ?? null,
            status: "open",
            counterparty: message.from_addr,
            canWait: candidate.canWait,
            history: [`asked ${message.sent_at?.slice(0, 10)}`],
          });
          entry.created.push({ kind: candidate.kind, ownerReason: owner?.reason ?? null });
          console.log(
            `      + ${id} ${candidate.kind} → ${owner ? `${nameOf(owner.userId)} (${owner.reason})` : "no owner"}${candidate.canWait ? " · can wait" : ""} · conf ${candidate.confidence.toFixed(2)}${showText ? `\n        ${items[items.length - 1].summary}\n        “${candidate.evidence}”` : ""}`
          );
        }
      } else {
        const sender = teammates.find((member) => member.id === message.attributed_user_id) ?? null;
        if (message.attributed_user_id) state.lastTeammateSenderId = message.attributed_user_id;
        const open = items.filter(
          (item) =>
            item.status === "open" &&
            outboundTouchesItem(
              { threadId: item.threadId, counterpartyEmail: item.counterparty },
              { threadId: thread.id, recipients }
            )
        );
        if (!open.length) {
          const answers = await judge(
            buildOutboundCommitmentState({
              senderName: sender?.name ?? "teammate",
              teammateNames: teammates.map((member) => member.name),
              subject: message.subject,
              newestText,
            }),
            outboundCommitmentQuestions()
          );
          entry.jev = answers?.handsOff?.noul ?? null;
          if (shouldSkipOutboundReview(answers as never)) {
            console.log(`${tag} Jev ${entry.jev?.toFixed(2)} → nothing open, no hand-off`);
            state.earlier.push(context);
            continue;
          }
        }
        const raw = await structured(
          OUTBOUND_SYSTEM_PROMPT,
          buildOutboundUserContent({
            teammates,
            sender: { name: sender?.name ?? "teammate", email: sender?.email ?? message.from_addr ?? "" },
            subject: message.subject,
            openItems: open,
            message: { to: message.to_addrs ?? [], cc: message.cc_addrs ?? [], sentAt: message.sent_at, newestText },
          }),
          "email_reply_reconcile",
          OUTBOUND_SCHEMA
        );
        const result = qualifyOutboundResult(raw, { newestText, teammates, openItemIds: open.map((item) => item.id), sender });
        entry.resolutions = result.resolutions.map((resolution) => ({ outcome: resolution.outcome }));
        entry.asksRecipient = result.asksRecipient;
        entry.created = result.newItems.map((item) => ({ kind: item.kind, ownerReason: item.kind }));
        const crossThread = open.filter((item) => item.threadId !== thread.id).length;
        console.log(`${tag} ${sender?.name ?? "unattributed"} · ${open.length} open${crossThread ? ` (${crossThread} from other threads)` : ""} · asks recipient: ${result.asksRecipient}`);
        for (const resolution of result.resolutions) {
          const item = items.find((candidate) => candidate.id === resolution.id);
          if (!item) continue;
          if (resolution.outcome === "answered") item.status = "done";
          if (resolution.outcome === "handed_off" && resolution.handoffTo) {
            item.ownerId = resolution.handoffTo.id;
            item.ownerName = resolution.handoffTo.name;
          }
          item.history.push(`${resolution.outcome} ${message.sent_at?.slice(0, 10)}${item.threadId !== thread.id ? " (other thread)" : ""}`);
          console.log(`      = ${item.id} ${resolution.outcome}${resolution.handoffTo ? ` → ${resolution.handoffTo.name}` : ""}${showText && resolution.note ? ` · ${resolution.note}` : ""}`);
        }
        const external = recipients.find((address) => !teammates.some((member) => member.email.toLowerCase() === address.toLowerCase())) ?? null;
        for (const created of result.newItems) {
          const id = `i${items.length + 1}`;
          items.push({
            id,
            threadId: thread.id,
            kind: created.kind,
            summary: ownerPerspectiveSummary(created.summary, created.owner.name),
            evidence: created.evidence,
            ownerName: created.owner.name,
            ownerId: created.owner.id,
            status: "open",
            counterparty: external,
            canWait: !created.dueDate,
            history: [`${created.kind} ${message.sent_at?.slice(0, 10)}`],
          });
          console.log(`      + ${id} ${created.kind} → ${created.owner.name}${created.dueDate ? ` due ${created.dueDate}` : ""}${showText ? `\n        ${created.summary}\n        “${created.evidence}”` : ""}`);
        }
      }
      state.earlier.push(context);
    }
  } catch (error) {
    if (!(error instanceof BudgetExceeded)) throw error;
    console.log(`\n${error.message}`);
  } finally {
    await sql.end();
  }

  const open = items.filter((item) => item.status === "open");
  for (const report of reports) report.openAtEnd = open.filter((item) => item.threadId === report.threadId).length;
  console.log(`\nStill open at the end (${open.length} of ${items.length}):`);
  for (const item of open)
    console.log(`  ${item.id} ${short(item.threadId)} ${item.kind.padEnd(8)} · ${item.ownerName ?? "no owner"} · ${item.history.join(" → ")}${showText ? ` · ${item.summary}` : ""}`);
  const byKind = new Map<string, { total: number; open: number }>();
  for (const item of items) {
    const row = byKind.get(item.kind) ?? { total: 0, open: 0 };
    row.total += 1;
    if (item.status === "open") row.open += 1;
    byKind.set(item.kind, row);
  }
  console.log(`By kind: ${[...byKind].map(([kind, row]) => `${kind} ${row.open}/${row.total} open`).join(" · ")}`);

  const reviewed = reports.flatMap((report) => report.messages).filter((message) => !message.skipped);
  console.log(
    `\n${reports.length} threads · ${reviewed.length} messages reviewed · ${jevCalls} Jev calls · ${modelCalls} model calls · $${spentUsd.toFixed(4)} spent`
  );
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "reply-tracking-eval-"));
  const file = path.join(directory, "report.json");
  const fd = fs.openSync(file, "wx", 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify({ model, days, spentUsd, reports }, null, 2));
  } finally {
    fs.closeSync(fd);
  }
  console.log(`Report (no message text): ${file}`);
}

main().catch(async (error) => {
  console.error(error);
  await sql.end().catch(() => undefined);
  process.exit(1);
});
