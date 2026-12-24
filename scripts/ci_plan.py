"""Select CI jobs from the checked-out merge, defaulting to full validation."""
import json
import os
from pathlib import Path
import subprocess


def git(*args):
    return subprocess.check_output(["git", *args]).decode("utf-8", "surrogateescape").rstrip("\n")


def changes(base):
    # No GitHub file-list limit. A rename must include both the old and new path.
    if git("rev-parse", "HEAD^1") != base:
        return []
    return git("diff", "--no-renames", "--name-only", "-z", base, "HEAD").split("\0")[:-1]


FULL = frozenset(("container", "browser", "postgres", "schema"))


def scope(paths):
    """Only explicitly known changes qualify for reduced private checks."""
    jobs = set()
    for path in paths:
        if path.startswith(("scripts/private/", "drizzle/", "lib/db/", ".github/")):
            return FULL
        if path.startswith(("docs/", ".ai/")) or ("/" not in path and path.endswith(".md")):
            continue
        if path.startswith(("test/browser/", "scripts/browser-")) or path == "playwright.config.ts":
            jobs.add("browser")
        elif path.startswith("scripts/eval-") or path.startswith("scripts/eval/"):
            continue
        elif path.endswith((".test.ts", ".test.tsx")):
            continue
        elif path.startswith(("components/", "hooks/")) or (path.startswith("app/") and path.endswith(".css")):
            # Browser regressions compile the production app. Public PRs also
            # exercise the packaged image before release.
            jobs.add("browser")
        elif path.startswith(("app/", "content/", "public/", "lib/")):
            jobs.update(("container", "browser"))
        else:
            return FULL
    return jobs if paths else FULL


def api(endpoint):
    return json.loads(subprocess.check_output(["gh", "api", endpoint], timeout=12))


def verified(repository, head, base, tree):
    # Only read metadata. Never download files from a PR or execute its output.
    root = f"repos/{repository}/actions"
    runs = api(f"{root}/workflows/ci.yml/runs?event=pull_request&head_sha={head}&status=success&per_page=5")
    for run in runs["workflow_runs"]:
        if (run["event"] != "pull_request" or run["conclusion"] != "success"
                or run["head_sha"] != head or (run.get("head_repository") or {}).get("full_name") != repository):
            continue
        receipt = f"verified-{base}-{tree}-{run['run_attempt']}"
        artifacts = api(f"{root}/runs/{run['id']}/artifacts?name={receipt}")
        if any(a["name"] == receipt and not a["expired"] for a in artifacts["artifacts"]):
            print(f"Reusing verification from {run['html_url']} for tree {tree}")
            return True
    return False


def reuse(event, tree):
    before = event["before"]
    if event.get("forced") or event.get("created"):
        return False
    # A normal merge has the old main and PR tip as its two parents.
    # A fast-forward publishes the checked PR tip directly.
    parents = git("show", "-s", "--format=%P", "HEAD").split()
    head = parents[1] if len(parents) == 2 and parents[0] == before else git("rev-parse", "HEAD")
    return verified(event["repository"]["full_name"], head, before, tree)


def main():
    event = json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text())
    kind = os.environ["GITHUB_EVENT_NAME"]
    private = event["repository"]["private"]
    tree = git("rev-parse", "HEAD^{tree}")
    jobs = FULL
    reused = False
    try:
        if kind == "pull_request" and private:
            jobs = scope(changes(event["pull_request"]["base"]["sha"]))
        elif kind == "push" and event["ref"] == "refs/heads/main":
            reused = reuse(event, tree)
            if reused:
                # Public main populates the build cache and collects performance data.
                jobs = set() if private else {"browser", "container"}
    except (OSError, subprocess.SubprocessError, ValueError, KeyError, TypeError) as error:
        print(f"::warning::Cannot establish prior coverage ({type(error).__name__}). Running all checks.")
    outputs = {key: str(key in jobs).lower() for key in ("container", "browser", "postgres", "schema")}
    outputs.update(tree=tree, reused=str(reused).lower())
    print(outputs)
    with open(os.environ["GITHUB_OUTPUT"], "a") as output:
        for key, value in outputs.items():
            print(f"{key}={value}", file=output)


if __name__ == "__main__":
    main()
