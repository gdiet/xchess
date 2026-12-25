# xChess

Chess without taking turns, for two players. The browsers talk directly to each other, there is no game server.

Create a game, send the link to the other player, and press "Ready" in both browsers. The rules are on the start page.

## Development

```
npm install
npm run dev      # local page with live reload
npm test         # tests of rules and turn flow
npm run build    # static page in dist/
```

To try it alone, open the link of a game in a second tab.

- `src/rules.ts`: the rules as pure functions
- `src/session.ts`: the course of a game between two browsers: turns, pause, lost contact
- `src/connection.ts`: how the browsers find each other, using [Trystero](https://github.com/dmotz/trystero)
- `src/board.ts`, `src/main.ts`: board and pages

Every push to the branch `webrtc` is tested and published with GitHub Pages. Design and plan are in `docs/` (in German).

## Licenses

The code is under the [MIT license](LICENSE). The pieces are the set "Celtic" by [Maurizio Monge](https://github.com/maurimo/chess-art), also under the [MIT license](public/pieces/LICENSE.txt).
