# Always-on personal VM

On an existing Linux VM, install Docker Engine with Compose 2.30+ and Python 3. Use your own SSH account with Docker access. Keep the private studio URL, studio pairing token and optional Site access token handy. From the checkout, run the installer with your SSH host name.

```sh
runner/deploy/ssh-install user@your-existing-vm
```

The helper sends a fixed list of runner source files over SSH and opens setup on the VM. Use `--copy-only` to stage an update without starting it. Setup writes credentials to a mode-0600 file in `~/.config/reel-studio` on the VM, builds the worker, then runs `codex login --device-auth` in an interactive container. Enable device-code sign-in in your ChatGPT security settings, open the URL printed by the CLI and enter its code yourself. The Codex login, Instagram tokens and publication journal persist on your VM in its private Docker volume. Keep one worker running for this studio. [OpenAI device sign-in](https://learn.chatgpt.com/docs/auth?surface=cli)

The installed command is `~/.local/share/reel-studio/current/deploy/operator`. Run `status` to check the containers and use the studio Settings page to verify its heartbeat. Use `stop` to pause the VM worker before using another one. `start` rebuilds the installed source and applies configuration changes. Docker must start at boot. Protect the VM and its backups as credentials.

App rendering works with outbound HTTPS alone. To accept public Linq webhooks or Instagram callbacks, create a DNS record for a domain you control pointing at this VM and open TCP 80 and 443. Run `operator configure linq` or `operator configure instagram` followed by `operator start`. The optional nonroot Caddy container obtains certificates and proxies only the Linq and Instagram routes. Register the exact webhook or callback address printed during setup with the corresponding provider. See the [provider setup guide](../README.md) and [Caddy automatic HTTPS documentation](https://caddyserver.com/docs/automatic-https).

A starting size for a single renderer is 2 vCPUs and 4 GiB of RAM. For comparison, DigitalOcean lists a regular Basic Droplet of that size with 80 GiB of disk at $24/month. Billing, backups and region choices depend on the host you authorize. [DigitalOcean pricing](https://www.digitalocean.com/pricing/droplets)
