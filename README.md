# Advanced Checkers

A browser-based checkers roguelike: play dark against the computer, spend captured-piece currency on power-up cards, and build your deck between games.

## Run locally

Install Node.js, then run `npm start` and open `http://localhost:8080`. The game loads `data/cards.csv` at launch, so serve the files over HTTP rather than opening `index.html` directly. No packages are required. Run the tests with `npm test`.

Select a piece to highlight its destinations, then select a highlighted square. After a jump, continue capturing or choose **End turn**; optional multiple jumps are enabled by default and can be disabled in settings. Play any affordable cards before moving; select a card and follow the on-screen targeting instructions. The game activity panel below your hand records moves, card plays, and reasons an action is unavailable. The computer plays light. Settings are applied to the next game. The debug panel shows both players' state.

Progress, settings, and lifetime statistics are stored in the browser's local storage. Clearing site data removes them. The draw pile is not recycled during a game. On a human loss, both decks and wallets reset; a draw preserves progress and skips the free card choice.
