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
- `src/connection.ts`: how the browsers find each other, using [Trystero](https://github.com/dmotz/trystero)
- `src/board.ts`, `src/main.ts`: board and pages

Every push to the branch `webrtc` is tested and published with GitHub Pages. Design and plan are in `docs/` (in German). What happens when a group loses contact is analyzed in [docs/split-brain.md](docs/split-brain.md).

## Licenses

The code is under the [MIT license](LICENSE). The pieces are the set "Celtic" by [Maurizio Monge](https://github.com/maurimo/chess-art), also under the [MIT license](public/pieces/LICENSE.txt).
