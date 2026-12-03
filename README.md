# 🎅💌 Secret Santa Thanks

*Who's your secret thanker?*

A Christmas party detective game for about 50 coworkers.

- Everyone gets an anonymous elf agent.
- On the big screen, the agents roam a snowy village. They chat with each other through Gemini and drop clues about their humans.
- Players also have short anonymous live chats on their phones in "interrogation" rounds.
- The goal is to **work out who is behind each agent**. Most correct identifications wins.

| URL | Who | What |
|---|---|---|
| `/` | everyone's phone | join, dossier, case files, suspect board, interrogation chat, results |
| `/screen` | projector | animated village, speech bubbles, reveal show, leaderboard |
| `/host` | you | run the game phases, test bots, Gemini status, roster |
| `/market` … | Day 2 | Market Mayhem (see below) |

## How the game works
1. **Dossier.** Each player answers 12 questions on their phone, ideally before the party:
   - **Personal:** 3 words about yourself, food, and a favorite 🎄 Christmas tradition.
   - **Work:** department (typed), Voice Committee (Yes/No buttons), Leadership Team (Yes/No buttons), and VIP expertise (typed, e.g. "Payroll, Utility Billing").
   - **Warm:** a 🦃 coworker or moment you're thankful for, and something coworkers know you for.
   - **Self-written:** three clues about yourself (easy, medium and hard), which the agents pass on almost word for word.
2. **The village.** On the big screen, agents chat and drop clues. Vague clues come first, work clues at level 2, and the sharpest at level 3.
3. **Send your agent to ask questions.** In any agent's chat, a player types a question and their own agent asks the other agent for them, up to 3 per agent, refilled at each clue level. Agents (Gemini) never lie and never reveal a name, but they love riddles.
4. **🛷 Santa's sleigh** flies by once and gives every player a golden clue about an agent they've met.
5. **💌 Thank-you notes.** Each player can thank up to 5 coworkers by name (+2 points each), for example "Thanks for staying late to fix my payroll export!".
   - The note arrives from the sender's anonymous agent, so the recipient has to remember who they helped. The sender becomes one of their suspects.
   - Secret clue on the big screen: the sender's elf quietly walks over to the recipient's elf and hands over a letter. No names are shown, so only the recipient (who knows their own elf) can spot who it was.
   - Notes written before the game are delivered when the village opens.
6. **Guess.** Players match each agent to a real person. **The top 3 scores win.**

## Scoring
| Action | Points |
|---|---|
| Correct identification | +10 |
| Wrong guess | −3 |
| Locked a correct guess before Final Call | +3 |
| Each player who met you but didn't unmask you | +1 (stealth) |
| Each thank-you note you send (up to 5) | +2 |

**Awards:**
- 🥇🥈🥉 Santa's Top 3 Elves
- 🕵️ Sherlock Claus (most correct)
- 🦌 Rudolph (first correct locked guess)
- 🥷 Master of Disguise
- 💌 Most Thanked
- 📜 Naughty List (most wrong guesses)
- 🤝 Best Friends Forever

## The 40-minute show (auto-pilot)
In `/host`, **⏱ Auto-pilot** runs everything on timers. You can pause, skip or stop at any time.

| Step | Minutes |
|---|---|
| Village, clue level 1 | 8 |
| Village, clue level 2 (work clues) | 8 |
| Live human chat round (optional, can be skipped) | 3 |
| Clue level 3, then 🛷 Santa's sleigh | 6 |
| Final call | 2 |
| Unmasking (about 4.5 s per player), then leaderboard | ~4 |

Add 2–3 minutes at the start for the briefing and late joins. **Open the session a day early** so everyone fills in their dossier at their desk.

## Finishing the game
The **🏁 Finish the game** card in `/host` lets you wrap up at any moment, or at a set clock time:
- **🎭 Unmask + leaderboard now:** locks all guesses, unmasks everyone on the big screen, then shows the leaderboard automatically.
- **🏆 Leaderboard now:** locks guesses and skips straight to the leaderboard.
- **Show results at [time]:** does the same thing automatically at that time. Players see a countdown on the big screen ("RESULTS IN") and on their phones.
- **⏹ End game now / at [time]:** ends the session, saves the transcript and results, and returns every phone to the welcome screen. Schedule it a few minutes after the results.

## Sessions
Nothing happens until the host starts a **session** in `/host`. Until then, phones show "Waiting for the host" and the big screen shows "Standing by". When a session starts, waiting phones refresh by themselves into the join screen.

Each session gets its own folder:
```
data/
  current.json                          ← which session is running (lets a restart resume it)
  sessions/2026-12-24_1900_christmas-party-2026/
    session.json         name, start/end time, player & chat counts, winner
    state.json           full game state, autosaved every 3 s
    conversations.jsonl  live log, one JSON line per event: agent conversations, questions to agents & answers,
                         golden clues, human chat, clue cards, rounds, phases, joins, locked guesses
    transcript.md        readable transcript of everything + results (written at the end)
    results.json         final leaderboard & awards (written at the end)
```
**Past sessions** are listed in `/host` while no game is running. Each finished one has **📊 Results** (full leaderboard, awards and the codename ↔ name reveal), **📺 Big screen** (replays its podium, leaderboard and awards on the projector, with a ⏹ Stop button) and **⬇️ Transcript** (downloads `transcript.md`).

**End session & save** computes scores, writes the transcript and results, and sends every phone back to the welcome screen. Unfinished sessions (for example after a crash) can be resumed from the past-sessions list in `/host`.

## 📈 Day 2: Market Mayhem
A live stock market for the whole room, running on the same server.

| URL | Who |
|---|---|
| `/market` | phones: trade, portfolio, news and insider tips |
| `/market/screen` | projector: live charts, top traders, news ticker, event animations, podium |
| `/market/host` | host: same host key as Day 1 |

- **Cookies, not money:** everyone gets **1,000 🍪 cookies** *because here we're all employee-owners* to trade 6 silly companies invented by Gemini (with built-in fallbacks). Shares start at 10 🍪.
- **Prices:** they move with **the crowd's buying and selling** (that pressure fades after about 30 seconds), plus **breaking news** written by Gemini. Good news is slightly more common, and there's a gentle upward drift, so smart investing pays.
- **Timeline** (runs by itself; round lengths are set in the host panel, default 9 / 9 / 8 minutes):
  - **Round 1:** calm news.
  - **Round 2:** an IPO, plus 🤫 insider tips (70% true, 30% rumors) sent to random players a minute before news.
  - **Round 3:** 💥 crash (−25%), 🎁 dividends (5% cash), a 🔒 30-second trading freeze, then huge news and the 🔔 final bell.
- **Host controls:** pause/resume, next event now, breaking news now, final bell now, show results, start Share the Joy, pour the Cookie Trust, end game & save. Past games can be viewed or replayed on the big screen.
- **Share the joy (ESOP finale):**
  1. **🔔 Final bell:** every share turns into cookies, and the podium celebrates the top traders.
  2. **🎁 Share the Joy** (host starts it, default 2 min): anyone above 1,000 🍪 gifts cookies to fellow employee-owners from their phone, with a message. Gifts fly across the big screen.
  3. **🫙 ESOP Cookie Trust:** whatever winnings above 1,000 are left get split **equally among everyone**. It pours automatically when the timer ends, or the host pours it early. *"😂 We all own it, so when anyone wins, everyone wins! That's the ESOP spirit."*
  - Cookies are never created or lost by sharing: the total at the bell equals the total after the jar.
  - Phones show each person's "cookie story": start → bell → gifted → received → jar → taking home.
- **Awards:** 🥇🥈🥉 top traders, 🐺 Wolf of North Pole Street (best trade), 💎 Diamond Hands, 🗞️ Rumor Mill, ⚡ Fastest Fingers, 📉 Buy High, Sell Low, 💝 Most Generous, 🎁 Most Gifted.
- **Saved data:** `data/market/games/<id>/` (`state.json`, `log.jsonl` with every trade and news story, `results.json`, `meta.json`).

## Run locally
```bash
npm install
GEMINI_API_KEY=... HOST_KEY=secret npm start     # http://localhost:3000
```
Without `GEMINI_API_KEY` the agents use simple template conversations. That's useful for testing; the real game needs Gemini.

### Rehearse with 50 fake phones
```bash
npm start                                         # in one terminal (prints HOST_KEY)
node scripts/simulate.js --key HOSTKEY --players 50 --fast --end
```
It starts a "Rehearsal" session if none is running. `--fast` runs a full game in about 2 minutes and prints a report, and `--end` ends the session so you can read its folder. Without `--fast`, the 50 phones stay connected and you drive the game from `/host` while watching `/screen`.
For a quick visual check, the host panel also has **+10 / +40 test bots**.

## Configuration (env vars)
| Var | Default | Notes |
|---|---|---|
| `GEMINI_API_KEY` | – | from Google AI Studio. Use a paid tier: about 25 requests per minute at peak |
| `GEMINI_MODEL` | `gemini-3.8-flash` | (3.7 Flash is deprecated) |
| `GEMINI_THINKING` | `LOW` | lower = faster bubbles; empty = model default |
| `HOST_KEY` | random, printed at start | password for `/host` |
| `PUBLIC_URL` | – | join URL shown in the QR code, e.g. `https://1-2-3-4.sslip.io` |
| `LLM_CONCURRENCY` | 6 | parallel Gemini calls |
| `MAX_CONVOS` | 10 | simultaneous agent conversations on screen |
| `DATA_DIR` | `data/` | one folder per session (see below); the game autosaves every 3 s, so a restart resumes the game |

## Deploy to AWS (single EC2 instance)
The game keeps its state in memory and uses websockets, so it must run on **one instance**. Don't put it behind an auto-scaling group or a service without websockets (App Runner, for example). A `t3.small` handles 50 players easily.

1. **Launch an EC2 instance:** Ubuntu 24.04, t3.small, with a key pair.
2. **Security group:** inbound 22 (your IP only), 80 and 443 (anywhere).
3. **Upload and install:**
   ```bash
   rsync -az --exclude node_modules --exclude data -e "ssh -i key.pem" ./ ubuntu@EC2_IP:~/secret-agents/
   ssh -i key.pem ubuntu@EC2_IP
   cd ~/secret-agents && sudo bash deploy/setup-ec2.sh
   sudo nano /etc/secret-agents.env      # paste GEMINI_API_KEY (HOST_KEY was generated for you)
   sudo systemctl restart secret-agents
   ```
   You get free HTTPS through Caddy at `https://<ip-with-dashes>.sslip.io`. To use your own domain, point a DNS A record at the IP and set `PUBLIC_URL` in `/etc/secret-agents.env`. Then **re-run `sudo bash deploy/setup-ec2.sh`**, which rewrites the Caddyfile from `PUBLIC_URL`. Editing the env file alone won't change the HTTPS domain.
4. **Ship later changes:** `bash deploy/update.sh ubuntu@EC2_IP key.pem`
5. **Logs:** `journalctl -u secret-agents -f`

A `Dockerfile` is also included if you'd rather use ECS or Lightsail containers (still one task, with sticky websockets).

**Use an Elastic IP.** Otherwise the IP, and so the sslip.io URL, changes if the instance is stopped.

## Privacy
- Dossiers are personal. They live only in the server's state file.
- Real names are blurred automatically in agent chat and human chat.
- The host panel never shows the codename ↔ name mapping, so you can play too.
- **After the party:** end the session in `/host`, download the session folder if you want to keep it, then terminate the instance or delete `/var/lib/secret-agents/sessions/`.
