# Personal cloud runner

Run this worker on an always-on machine you control with Node.js 22+, Codex CLI signed in through the owner's eligible ChatGPT plan, and the private studio deployed. The runner downloads attached media, plans original motion-graphic drafts, renders private vertical MP4 files, and sends them back through the originating conversation. Keep the worker and its publishing journal on durable storage. The app and credentials serve a single operator.

## Run

From the project root:

```sh
npm ci --prefix runner/media
node --env-file=/path/outside/checkout/runner.env runner/main.mjs
```

Set the following in a private environment file or your host's secret manager. Keep tokens outside the project and out of command history.

| Variable | Value |
| --- | --- |
| `REEL_STUDIO_URL` | The origin of the studio. Use HTTPS in the cloud. Local development accepts a loopback HTTP origin. |
| `REEL_RUNNER_TOKEN` | The pairing token set for the private studio. |
| `SITES_ACCESS_TOKEN` | The private Site's service access token when its platform requires service access. The runner sends it only to the studio origin. |
| `REEL_RUNNER_STATE_DIR` | Durable, owner-only directory for OAuth connections and publication receipts. Defaults to `~/.local/state/reel-studio`. |
| `LINQ_API_KEY` | Optional Linq Partner v3 key for the iMessage line. |
| `LINQ_TRANSPORT` | `poll` for an outbound-only local Mac or `webhook` for a reachable webhook (default). |
| `LINQ_START_AT` | ISO 8601 enrollment time for a new polling connection. The first launch defaults to its current time and persists enrollment. |
| `LINQ_WEBHOOK_SECRET` | Standard Webhooks signing secret for the Linq subscription. |
| `LINQ_ALLOWED_SENDERS` | Comma-separated phone numbers in international format (or exact iMessage emails) allowed to send references. |
| `LINQ_LINE` | Expected Linq recipient number. Required for polling. |
| `REEL_RUNNER_PUBLIC_URL` | Public HTTPS origin of the runner for Instagram sign-in, e.g. `https://runner.example.com`. |
| `META_APP_ID`, `META_APP_SECRET` | Credentials for your own Meta business app, used server-side for Instagram sign-in. |
| `META_LOGIN_CONFIG_ID` | User access token configuration ID from Facebook Login for Business. Without a configuration ID the dialog requests the four scopes explicitly. |
| `RUNNER_HOST`, `RUNNER_PORT` | Linq and OAuth listener address. Defaults to 127.0.0.1 and 8788. |
| `INSTAGRAM_ACCOUNTS_FILE` | Optional path to an owner-only JSON file of authorized Instagram profiles. |
| `META_GRAPH_VERSION` | Optional supported Facebook Graph API version, default v24.0. |

The worker starts without Linq or Instagram credentials for app intake, account suggestions, rendering, editing and download. Its claim request advertises only configured integrations. A web-hosted service shared with customers needs an inference agreement or integration that permits that use. This runner uses the individual owner's signed-in Codex installation.

## Optional audio inspection on an Apple Silicon Mac

The Mac can identify sounds locally with YAMNet and transcribe detected speech with whisper.cpp. Public Reel audio also uses a disposable Chromium container when the platform exposes a playable track. Uploaded clips can use the local models directly.

From the Reel Studio project directory, install `whisper.cpp` and `uv` with Homebrew if needed. Start Docker Desktop for public playback, then run:

```sh
brew install whisper.cpp uv
python3 runner/macos/setup-audio.py
python3 runner/macos/setup-audio.py --check
```

For uploaded clips only, add `--local-only` to both Python commands. The helper uses native CPython 3.12.11, obtained through `uv` when needed, and pins LiteRT 2.1.5 with its Python dependencies. It verifies both model SHA-256 digests, installs them under `~/Library/Application Support/Reel Studio/models`, and prepares `audio-runtime` beside that directory. The Docker build creates `reel-studio-public-audio:local` from `runner/capture/`. The default Docker executable is `/usr/local/bin/docker`. Manual runner installations can set `REEL_DOCKER_BIN` if their Docker CLI is elsewhere.

The `--check` command verifies model bytes, runs YAMNet and Whisper against synthetic silence, and runs an offline smoke test of the sandbox image. The agent picks up the components on subsequent inspections. [YAMNet audio classifier](https://ai.google.dev/edge/mediapipe/solutions/audio/audio_classifier#yamnet_model_recommended) · [Whisper model distribution](https://huggingface.co/ggerganov/whisper.cpp/blob/f281eb45af861ab5e5297d23694b7d46e090c02c/ggml-base-q5_1.bin)

## Text your agent

Set up a Linq iMessage line and authorize your phone with Linq. On a shared line, text the agent first. On a Mac, set `LINQ_TRANSPORT=poll`, set `LINQ_LINE` to the agent's Linq number in international format (including +), `LINQ_ALLOWED_SENDERS` to the operator's number or iMessage email, and `LINQ_START_AT` to the current ISO 8601 timestamp. Start the runner. Every 15 seconds it uses authenticated outbound requests for matching direct chats and their messages. It records enrollment and a checkpoint on disk. After sleep or a restart it reads retained messages since the last checkpoint, with a two-minute overlap for delayed indexing. Provider message IDs prevent duplicate intake. The runner must be awake to generate and reply. Linq's retention policy limits how far back it can recover messages. Messaging appears online once an authenticated scan succeeds.

[Linq chat listing and filters](https://docs.linqapp.com/channel/imessage/api/resources/chats/methods/list_chats/) · [Linq message pagination](https://docs.linqapp.com/channel/imessage/api/resources/chats/subresources/messages/methods/list/)

For persistent cloud webhook delivery, set `LINQ_TRANSPORT=webhook`, put HTTPS in front of the runner's listener and configure a v3 Linq subscription for `message.received`, pointed at `https://your-runner.example/webhooks/linq?version=2026-02-03`. Save the subscription signing secret in `LINQ_WEBHOOK_SECRET`. Expose the webhook path and, when using Instagram sign-in, `/connect/instagram` and its subpaths. The studio can remain private.

For a local trial the official Linq CLI provides a temporary signed relay:

```sh
linq webhooks listen --events message.received --forward-to http://127.0.0.1:8788/webhooks/linq
```

Use a CLI release supporting forwarded Standard Webhooks headers (2.5.1+). Store the signing secret printed for this relay session in the runner environment and restart the runner with it. The relay secret changes when the session is recreated. For the permanent webhook, use its own subscription secret instead. Never paste either into an iMessage.

Each account has its own creative memory. In **Accounts → select an account → Account memory**, review, edit or forget learned preferences. Account-wide directions can take effect at once. Similar feedback or edits across two independent drafts establish a preference. A recut of the same draft counts once. The planner receives only active preferences from the destination account. Open a draft’s account preferences to see the guidance supplied at creation. In the iMessage conversation, “For future videos on this account, keep the pixel look” adds feedback without making another video. “Revise the GPU draft with faster cuts” also requests a new cut. The agent asks which draft you mean if it has delivered several matches.

Send a public Reel link and a direction such as “Use this opening for @orbitnotes.” You can also send a video file (up to 25 MiB) or describe the creative format if the platform blocks inspection. An unassigned reference opens an account recommendation for review. A rendered draft is returned as an iMessage attachment with a private link to its editable workspace when the original reference came through Linq. An iMessage link opens on the phone when the studio has a reachable HTTPS origin.

The receiver verifies Standard Webhooks signatures over the raw request, checks a five-minute window, accepts only allowed direct senders, and sends the stable provider message ID to the app for replay deduplication. A delivery status, an outbound echo, a group message or an unapproved sender never creates a reference. Limits are 25 MiB per source and 32 MiB per rendered file.

[Linq webhook guide](https://docs.linqapp.com/channel/imessage/guides/webhooks/) · [Linq CLI](https://github.com/linq-team/linq-cli) · [Attachments and sending](https://docs.linqapp.com/channel/imessage/guides/messaging/attachments/)

## Publish approved videos

For in-app sign-in, use a professional Instagram account linked to a Facebook Page you manage. Reel Studio uses Facebook Login for Business because Meta supports private video uploads with this login flow.

1. In your Meta developer account, create or select a business app, enable Facebook Login for Business and the Instagram API with Facebook Login. Configure a **User access token** login configuration with `pages_show_list`, `pages_read_engagement`, `instagram_basic`, and `instagram_content_publish`. Grant access to the Page and its linked Instagram account. Your role or business assignment may require additional permissions. Development mode serves eligible app-role accounts. Serving other businesses can require Advanced Access and App Review.
2. Add the exact public HTTPS callback `https://your-runner.example/connect/instagram/callback` to **Valid OAuth Redirect URIs** in your Meta login settings. Use your real host. Put `REEL_RUNNER_PUBLIC_URL`, `META_APP_ID`, `META_APP_SECRET`, and `META_LOGIN_CONFIG_ID` in the runner's private environment and start the runner. Configure the reverse proxy to omit query strings from access logs for the connection routes. Run one instance for these routes, or keep browser traffic pinned to the initiating instance for the 15-minute login session.
3. In Reel Studio, open **Accounts → Connect Instagram**, sign in with Meta, and choose the linked Instagram handle to connect. Repeat for another profile. Add or edit the studio account profile with that exact Instagram handle. The next worker check-in makes it available for direct publication.
4. To renew revoked access, connect the same profile again. On each sign-in the server exchanges the authorization code for a user token, upgrades it, and obtains a long-lived Page token. Meta documents that this type of Page token has no scheduled expiration. Changes to your account, role or permissions can invalidate it and require sign-in. Only the selected Page token is written to the runner's owner-only state directory. No browser or studio API receives the token. Protect and back up this directory as a secret. Revoke access in Meta business integrations when disconnecting an account.

The app issues a single-use five-minute connection ticket for its owner. The runner binds each Meta callback and account selection to the browser's private session. If the runner restarts mid-login, start again from Accounts. The provider login, selection and connection do not publish anything.

[Facebook Login for Business](https://developers.facebook.com/docs/facebook-login/facebook-login-for-business/) · [Long-lived Page access tokens](https://developers.facebook.com/docs/facebook-login/guides/access-tokens/get-long-lived/) · [Instagram account setup](https://developers.facebook.com/docs/instagram-platform/instagram-api-with-facebook-login/get-started/)

An existing Page token can also be provisioned manually. For a single account, set `INSTAGRAM_HANDLE`, `INSTAGRAM_USER_ID` (the Instagram professional account ID) and `INSTAGRAM_ACCESS_TOKEN`.

For multiple profiles, set `INSTAGRAM_ACCOUNTS_FILE` to a private file containing an array such as:

```json
[{"handle":"@orbitnotes","externalId":"YOUR_IG_USER_ID","accessToken":"YOUR_PAGE_TOKEN"}]
```

The runner compares Meta's actual account ID and username with the selected app profile before upload. It privately uploads the MP4 to Meta's resumable upload endpoint, waits for FINISHED, and issues the publish call for the approved revision. The account token stays on the worker. A lost final response is marked uncertain for manual review; the receipt journal prevents automatic duplicate dispatch of that revision. For other platforms, use the app's download or device share action and complete publication in the platform.

[Meta Instagram content publishing](https://developers.facebook.com/docs/instagram-platform/content-publishing/)

## Verify with fixtures

```sh
node --test runner/*.test.mjs
```

Tests use simulated external responses and a local throwaway HTTP server. No provider credentials are required.

## A Mac with the private hosted workspace

The login agent runs while the Mac is awake and you are logged in. Its configuration and credentials are under the owner's Library/Application Support/Reel Studio directory, outside the checkout. Check its status with `node runner/macos/install.mjs status`. After a runner source update, run `node runner/macos/install.mjs install` again to copy the updated version.

For iMessage, run `node runner/macos/connect-linq.mjs` in Terminal. Sign in, enter the phone you will send from and use the assigned Linq number. The Mac reads authorized incoming messages using Linq's authenticated API. This mode can catch up after sleep and works without a publicly accessible webhook.

For Instagram, run `python3 runner/macos/connect-instagram.py`. Enter your own Meta business app credentials at the local prompt. Register the hosted workspace's `/api/instagram/callback` as the callback URL. Open **Accounts → Connect Instagram** on this Mac and select the profile. The signed-in workspace hands the login back to the loopback listener on this Mac. After authorization, you can approve posts in the app from your phone while the Mac is awake.
