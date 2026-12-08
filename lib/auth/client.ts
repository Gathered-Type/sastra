"use client";

import { createAuthClient } from "better-auth/react";
import { magicLinkClient } from "better-auth/client/plugins";
import { passkeyClient } from "@better-auth/passkey/client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";

export const authClient = createAuthClient({
  // The OAuth plugin carries an assistant's signed connection request through
  // sign-in and approval. It acts only on pages whose URL holds that request.
  plugins: [magicLinkClient(), passkeyClient(), oauthProviderClient()],
});

export const { signIn, signOut, signUp, useSession } = authClient;
