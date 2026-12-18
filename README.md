# 2048

2048 game with versus multiplayer, live at https://2048.ekkman.xyz

- `index.html` — the whole game (solo + versus UI)
- `worker.js` — Cloudflare Worker backend for versus rooms (Durable Object per room), deployed at https://game2048-api.ekkman.workers.dev
- `CNAME` — GitHub Pages custom domain

Frontend is hosted on GitHub Pages (HTTPS from GitHub, Cloudflare DNS record is DNS-only / proxy off).
