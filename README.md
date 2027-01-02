# Griddy Guessy

A word game for friends, after Cross Clues. The grid has a word for every row and every column. Each player secretly holds one square and gives one clue that fits both of its words. The others work out which square it is.

A room is a link. Anyone who opens it is playing. You can belong to many rooms: going elsewhere keeps your place, and only leaving for good gives it up.

## Rules

- Everyone holds a random square that has had no clue yet. Two people may hold the same one without knowing.
- While a clue is on the table, nobody else can give one. When it has been guessed, right or wrong, its square is used up, and anyone else who held that square draws a new one at random.
- There is one clue on the table at a time, for everyone to think about. The others can write theirs meanwhile. Once given, a clue can't be changed or taken back. A word that has been guessed can't be a clue again in the same grid.
- Anyone but the giver can vote for a square by tapping it, and everyone sees whose votes are where. Tapping it again takes the vote away. Anyone who has voted can press the button that locks their square in for the whole table: nobody else has to do anything. Every clue gets one guess. A right guess fills the square. A wrong guess uses it up, and the end shows where it belonged.
- There are no turns: anyone can give the next clue. The game is over when every square has had its guess.
- The word cards are two-sided, with two words on each side. They stay in their places for four grids: as laid, turned upside down, flipped over, and turned again. Then new cards are dealt. The box of 50 gives twenty 5 by 5 grids with no word repeated.
- A player who disconnects or goes to another room shows as away after 5 seconds, and keeps their square, clue and votes until they leave for good (or stay away for 30 days). Nobody's absence holds up the others.
- Your name is who you are in a room. Coming in from another phone with a name that is there already, you are asked if it is you. If it is, both devices are the same player. If not, you choose another name. Nothing stops someone from saying they are you: a room is for people who trust each other with its link.
- The game can't get stuck. While two people are here, one of them always has a move, and every clue or guess brings the end nearer. `core/game.test.ts` checks both over random games.

*Clues so far*, under the players, lists the clues that have had their guess, and everyone who had voted: bold if they were right, faint if they were wrong, and underlined if they locked it in. A missed clue doesn't show where it belonged, or that somebody had it right, until the end.

Every grid is recorded. *Past grids* in the menu lists the finished ones, and any of them can be gone through clue by clue, guessing for yourself before seeing what the group did. Anyone with the room's link can see its past grids; the one being played is not listed, because its record has everyone's secrets.

## Notifications

Off until someone turns them on for a room, in its menu, on each device they want them on. They then hear when there is a clue to guess, or when theirs has been guessed, but only if they are away: nobody is told about a room they have had on a screen, on any device, in the last two minutes. A screen nobody has touched for ten minutes doesn't count. If they come back, or the clue is guessed first, nothing is sent. When nobody at all is connected, whatever is waiting is sent at once, because the server may be about to sleep.

This is standard Web Push, sent by the server itself, so there is no account to set up anywhere. The server makes its own keys the first time and keeps them with the games. `NOTIFY=off` turns the whole thing off, and `NOTIFY_CONTACT` (a `mailto:` or `https:` address) tells the browsers' push services whom to ask about it.

On an iPhone or iPad, Apple only allows notifications for pages that have been added to the Home Screen.

## Sharing

On a phone, *Share* hands over the room's link with a picture of the board and the clue on the table. The picture is drawn on the phone (`web/picture.ts`) from what everyone can see, so whoever gave the clue can share it without giving it away.

## On a Home Screen

The menu and the start page offer to add the game to a phone's Home Screen, or to install it on a computer, wherever the browser can. Where only the browser's own menus can do it (iPhones, iPads, Safari on a Mac), the page says what to press. Apps added that way start with none of the browser's storage, so the address they are added with carries the player's name, rooms and place in them (`web/device.ts`). It is only believed by an app that has nothing yet, never by a browser, so sending it to someone by mistake doesn't make them you.

## Updates

The service worker shows notifications and keeps the font. It never keeps the page, so it can't hold an old one back. An app that stays open looks for a new version whenever someone comes back to it (`web/update.ts`). The server and the page are published separately, so a server must go on working with the page before it: see `OLDEST` in `core/protocol.ts`.

## How it is built

- `core/game.ts` is the whole game: plain data and pure functions. `step(state, event, now)` gives the next state or the reason a move was refused, and `viewFor(state, player, now)` gives what one screen may show. It knows nothing about sockets, clocks or files. `core/cards.ts` has the word cards and how they turn, and `core/protocol.ts` the messages.
- `core/record.ts` turns each move into facts to keep for good (who held what, every clue, vote and guess, and when) by comparing the game before and after, and reads them back for the review pages. The facts need no rules to understand, so they outlive changes to the rules.
- `server/` holds the rooms: who is connected, when to tick, and sending each player their own view after every change. One SQLite file keeps each room as it is now and a record of every grid played, so a stopped machine forgets nothing.
- `web/` shows the latest view and sends moves. It decides no rules, and never receives a secret its player should not know.

## Working on it

```
bun install
bun run dev      # http://localhost:8080
bun run test     # the rules, and the server over real WebSockets
bun run play     # a whole game with three players in real browsers; screenshots in test/shots
```

`bun run speed` times everything a player does, from the tap to the frame that shows it. Both need Chromium (`CHROMIUM=/path`), and both run on a deployed site with `URL=https://…/`. `DELAY=60` adds 60 ms each way, like a phone network.

## Deploying

The server is one program with one folder of data, and needs nothing from any particular host. The page is plain files, served by the same program or from anywhere else.

- **Any host with containers:** `bun run image`, then `docker run -p 8080:8080 -v games:/data griddy-guessy`.
- **Any Linux machine over ssh:** `scripts/deploy-vm.sh <host>`.
- **As it runs now:** the page on GitHub Pages (https://joshuamandel.com/griddy-guessy/), published by `.github/workflows/pages.yml` on every push, and the rooms on Fly (`scripts/deploy-fly.sh`). The Fly machine sleeps when nobody is connected. So that forgotten tabs don't keep it awake, the server lets go of a room that nobody has had on a screen for 5 minutes, or played in for 30. Each page reconnects by itself when someone looks at it.

If the page is served from a different address than the rooms, build it with `GAME_SERVER=wss://rooms.example.org` and give the server `ORIGINS=https://page.example.org`.

### Backup

Optional, and off unless a bucket is named. When it is on, [Litestream](https://litestream.io) copies every move to an S3-compatible bucket within a second or so, and a machine that starts with no data fetches it from there. Any state of the last 30 days can be restored. If the bucket can't be reached, play goes on and the backup catches up later; `/healthz` says `"backup":"behind"` meanwhile.

It is turned on by setting `BUCKET_NAME`, and off by removing it. The other settings are the usual ones for S3:

| | Cloudflare R2 | Amazon S3 | Fly (Tigris) |
|---|---|---|---|
| `BUCKET_NAME` | yours | yours | set by `fly storage create` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY` | an R2 API token | an access key | set for you |
| `AWS_ENDPOINT_URL_S3` | `https://<account>.r2.cloudflarestorage.com` | not needed | set for you |
| `AWS_REGION` | `auto` | the bucket's | set for you |

Use a bucket, or a `BACKUP_PATH` in one, for one server only. Two servers writing to the same place spoil it.

`bun run test:backup` tries all this against a real S3 server in Docker: losing the machine, stopping straight after a move, a frozen machine, and a bucket that is out of reach. Only that server and Fly's Tigris have been tried so far.
