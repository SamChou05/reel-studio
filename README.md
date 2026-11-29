# Reel Studio

Reel Studio is a private workspace for turning a reference Reel into an original, branded short. Send a Reel and an account handle by iMessage, or add a link, video or creative brief in the app. The account profile describes the audience and voice. If you omit the destination, review the suggested account or approve a new profile before rendering. An Instagram username is registered separately through Instagram.

## Review a video

1. Open the workspace and create an account profile, or choose **Load example** to try a rendered sample.
2. Submit a reference. If the original platform hides the video, attach an MP4, MOV or WebM (up to 25 MiB), or describe the hook, pacing and ending.
3. Open the finished draft. Change its opening title, caption or trim. Title and trim edits render an updated file. Caption edits save directly. Download the MP4, share it from your device, or confirm publication to a connected professional Instagram account.

The first video format uses original illustrated motion graphics, on-screen text and synthesized audio. The owner's signed-in Codex CLI studies accessible frames and plans the scenes. The personal renderer encodes the MP4 with FFmpeg. A reference with accessible metadata alone provides less visual detail than an uploaded clip.

## Personal runner

The private hosted workspace stores profiles, references, draft revisions and media. The renderer runs under your account on a Mac or a Linux host. A sleeping Mac resumes its queue when it wakes. Until iMessage is connected, app intake and editing are available through the same queue.

See [runner setup](runner/README.md) for configuration, Linq onboarding, Instagram authorization and provider verification. The app never publishes a proposed draft until its owner confirms the destination and revision.

On a configured Mac, use these commands from this checkout:

```sh
node runner/macos/install.mjs status
node runner/macos/connect-linq.mjs
```

Sign in to Linq in that terminal and authorize your personal iMessage sender. The setup displays the number to text. For direct publishing, the Instagram professional account must be linked to a Facebook Page you manage and have granted Reel Studio publication access. Sharing or downloading a file does not mark a published post.

## Local development

Use Node.js 22.13 or later. The workspace uses Vinext, Cloudflare D1 and R2. Install dependencies and build the worker:

```sh
npm ci
npm ci --prefix runner/media
npm run build
```

Apply the schema once to a new local database, then run the preview on loopback:

```sh
npx wrangler d1 execute DB --local --config dist/server/wrangler.json --persist-to .wrangler/state --file drizzle/0000_tiresome_prodigy.sql
npm start -- --port 4173 --var REEL_LOCAL_DEV:1
```

Open http://127.0.0.1:4173. In Settings, create a pairing token for your own renderer. Supply the token and the studio origin to the runner through its private configuration. A hosted private Site also requires its service access token. The local preview flag is restricted to loopback. Production uses Sites authentication.

```sh
npx tsc --noEmit
node --test runner/integrations.test.mjs
```

Media and model work require a signed-in Codex session on the runner. External delivery tests require your real Linq number, and direct publication requires Instagram authorization.
