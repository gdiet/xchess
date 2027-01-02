# xChess

Chess without taking turns, for two players or two teams, with up to 10 people including those who watch. The browsers talk directly to each other, there is no game server.

Create a game, send the link to the others, choose your sides, and press "Ready" in the browsers of all players. The rules are on the start page.

## Development

```
npm install
npm run dev      # local page with live reload
npm test         # tests of rules and turn flow
npm run build    # static page in dist/
```

To try it alone, open the link of a game in a second tab.

- `src/rules.ts`: the rules as pure functions
- `src/session.ts`: the course of a game between several browsers: turns, shared plans, pause, lost contact
- `src/bots/`: bots, and how they take part in a game
- `src/arena.ts`: games between bots without browser
- `src/connection.ts`: how the browsers find each other, using [Trystero](https://github.com/dmotz/trystero)
- `src/network.ts`: estimate whether the own network allows direct connections, shown under "Connection"
- `src/board.ts`, `src/main.ts`, `src/bot-page.ts`: board and pages

Every push to the branch `webrtc` is tested and published with GitHub Pages. Design and plan are in `docs/` (in German). What happens when a group loses contact is analyzed in [docs/split-brain.md](docs/split-brain.md).

## Bots

A bot plays one color, against people or another bot. Create a game, then open `bot.html` in another window and let the bot join with the link of the game. The address says which bot plays, for example `bot.html?bot=greedy&attack=2&color=black#<game>`. Keep the page of the bot visible, browsers slow down hidden pages. Next to the board are buttons to pause, to play a single turn, and to continue.

The arena lets bots play against each other as fast as possible and compares them:

```
npm run arena -- greedy greedy:attack=2,defense=1 random --games 1000
```

A new bot is a file in `src/bots/` and an entry in `src/bots/index.ts`. It has named numbers as parameters, sees the board without the plans of the enemy, and returns the plans that it would like to have. `src/bots/random.ts` is a short example. All bots have the parameter `reactionMs`: while short turns are running, they make one plan in this time, 800 ms by default. Before pressing "Ready", at the start, after a pause and in long turns, they make all their plans.

## Licenses

The code is under the [MIT license](LICENSE). The pieces are the set "Celtic" by [Maurizio Monge](https://github.com/maurimo/chess-art), also under the [MIT license](public/pieces/LICENSE.txt).
