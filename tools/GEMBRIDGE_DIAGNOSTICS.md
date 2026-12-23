# GemBridge diagnostic (read-only)

Python standard-library script, compatible with Ubuntu and Windows. It does not restart services, modify configuration, send authenticated requests, or read HTTP response bodies.

## Run on Ubuntu (ragchatbot)

From the project root:

```bash
python3 tools/gembridge_diagnose.py --peer tk --output /tmp/jp-block-subs-gembridge-diagnostic.json
```

## Run on Windows (tk)

From PowerShell in `D:\jp-block-subs`:

```powershell
py -3 .\tools\gembridge_diagnose.py --peer ragchatbot --output "$env:TEMP\jp-block-subs-gembridge-diagnostic.json"
```

## What it collects

- Timestamp, OS, CPU count, load average, memory, top processes.
- GemBridge and TSDProxy systemd state, process IDs, listening sockets, filtered unit journal.
- Local TCP samples for gateway/proxy ports; unauthenticated HTTP timing for GemBridge `/` and `/mcp`, including five repeated samples per endpoint to expose jitter.
- CloudCLI local `/` and `/health` timing (when present).
- Tailscale backend state (parsed locally without truncating large tailnets), peer ping, peer DNS and TCP reachability.
- Recent CloudCLI error-log lines matching errors, 502s, model errors and timeouts.

Secrets, bearer tokens, JWTs, email addresses and IPs in log lines are redacted. Tailscale peer IPs needed for connectivity tests remain in the structured peer section. HTTP response bodies and full Tailscale device/account data are not retained.

## Interpretation

- Fast localhost TCP/HTTP + slow ChatGPT/MCP calls: investigate the MCP client/transport or authenticated reverse-proxy path, not shell execution.
- Slow/failing local `8787/mcp`: investigate GemBridge process/event loop and host load.
- TSDProxy health-check failures with healthy local CloudCLI `/health`: investigate TSDProxy upstream health-check/re-resolution and its timing.
- CloudCLI `502` or `unrecognized_model`: fix the configured provider/model or upstream inference gateway separately; this can break CloudCLI tasks but is not proof that GemBridge MCP itself is broken.
- Peer ping over DERP followed by direct: NAT traversal/path establishment is changing; compare repeated samples rather than one ping.

## Findings from 2026-12-22

- `task-gateway.service` was active. Local unauthenticated `127.0.0.1:8787/mcp` returned HTTP 401 quickly; this is expected for a probe without credentials.
- `tsdproxy.service` logged three consecutive health-check failures and re-resolution for proxy `cloudcli`.
- `/etc/tsdproxy/proxies.yaml` maps `cloudcli` HTTPS to `http://127.0.0.1:3001` with Funnel enabled.
- Local CloudCLI `/` and `/health` later returned HTTP 200.
- CloudCLI error log contains upstream 502 responses and an `unrecognized_model` error for `minimax-m3.1-flash[1m]`; this needs provider/model validation if CloudCLI is involved in the affected workflow.
- Tailscale peer `tk` later pinged over a direct route at about 13 ms. TCP 443 succeeded; 22 and 54813 did not respond.

These observations narrow the fault but do not prove that the CloudCLI proxy is the transport used by the ChatGPT GemBridge connector. Do not restart services based only on these findings.

## Follow-up snapshot — 2026-12-22 16:38 +07

- Diagnostic script syntax check and live Ubuntu run succeeded. Snapshot written to `/tmp/jp-block-subs-gembridge-diagnostic-ubuntu.json` (outside the repository).
- `task-gateway.service` and `tsdproxy.service` were both active with `NRestarts=0`.
- GemBridge localhost `/mcp` returned HTTP 401 in 3.4–4.0 ms over five probes; this is the expected unauthenticated response. `/` returned HTTP 404 in 2.8–3.6 ms. Local TCP to 8787, 8080 and 54813 succeeded 5/5 each.
- Tailscale was `Running`, self online, with 31 peers. `tk` pinged via endpoint `27.68.76.53:41641` in 13 ms. TCP 443 succeeded; 22 and 54813 timed out (not evidence of failure unless those ports are expected to be open on `tk`).
- No matching warning/error lines appeared in the filtered `task-gateway`/`tsdproxy` journal window during this second snapshot.
- This supports a fault beyond Ubuntu's local GemBridge listener. It does not distinguish the authenticated reverse-proxy route from the ChatGPT MCP client/transport. Windows-side diagnostic execution remains pending because the Windows GemBridge endpoint was unavailable during this run.
