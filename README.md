# Advanced Checkers

A browser-based checkers roguelike: play dark against the computer, spend captured-piece currency on power-up cards, and build your deck between games.

## Run locally

Install Node.js, then run `npm start` and open `http://localhost:8080`. The game loads `data/cards.csv` at launch, so serve the files over HTTP rather than opening `index.html` directly. No packages are required. Run the tests with `npm test`.

Select a piece to highlight its destinations, then select a highlighted square. After a jump, continue capturing or choose **End turn**; optional multiple jumps are enabled by default and can be disabled in settings. Play any affordable cards before moving; select a card and follow the on-screen targeting instructions. The game activity panel below your hand records moves, card plays, and reasons an action is unavailable. The computer plays light. Settings are applied to the next game. The debug panel shows both players' state.

Progress, settings, and lifetime statistics are stored in the browser's local storage. Clearing site data removes them. The draw pile is not recycled during a game. On a human loss, both decks and wallets reset; a draw preserves progress and skips the free card choice.

## Adding a card

The CSV supplies card names, descriptions, target-interaction text, costs, and offer data; its English text is not executable. Implement the behavior in a module under `src/card-effects/` and register it in `src/card-effects/index.js`. Every definition has a unique lowercase `name`, a `targetKind` (`piece`, `captured`, or `player`), a `targets({ game, side, canTarget })` function, and an `apply(context)` function. Target functions return objects such as `{ kind: 'piece', pieceId }`; use `pieceTargets` so existing target-protection modifiers are respected. Put card-specific restrictions and optional rejection explanations in the module. Use optional `validate(context)` for extra choices before mutation. The context provides `game`, `side`, `target`, `piece`, `player`, `card`, `config`, and shared engine `operations`. If a card needs a second square, provide `destinations(game, side)`, `destinationPrompt`, and `invalidDestination` as in Retreat. Add focused tests for valid and invalid uses, including costs and card consumption.

Persistent effects use an optional `power` definition with a `scope` (`piece`, `player`, or `game`), a unique `key` within that scope, a `set(owner, value, game)` function, and `hooks`. Setters must validate before changing state. Apply powers with the corresponding engine operation (`applyPower`, `applyPlayerPower`, or `applyGamePower`); they record activation order. Piece powers follow a brainwashed piece and end when it is captured; revived pieces start without powers. Player and game powers last until removed or the game ends. Reapplying an active key updates its existing modifier without changing its original position; removing and reapplying it places it last. Each hook runs applicable active modifiers in activation order. Capture phases are separate: `beforeCapture` can block removal, while `afterCapture` runs only on a successful capture. This preserves armor-before-bomb behavior regardless of application order.

Current hooks cover movement (`canMove`, `extraMoves`), capture eligibility and resolution (`canCapture`, `beforeCapture`, `afterCapture`), targeting (`canTarget`), promotion (`promotion`), points (`points`), and capture log details (`captureNotice`). Hooks receive a mutable event and their owning state; the engine supplies the applicable piece and/or player scopes, as well as game scope. Add a new shared hook only when a card needs an engine event or scope not already exposed; implement the card-specific response in its module rather than adding a name check to the engine. Card modules may also define purchase pricing and `onPurchase`, as Banker does.

## Player vs player (online)

Choose **Play online** in the header. One player picks **Host game** and shares the five-character code; the other enters it and picks **Join game**. The host plays dark and moves first; the guest plays light with the board flipped. Connections are peer-to-peer via [PeerJS](https://peerjs.com) (loaded from a CDN, using the public PeerJS broker for signalling), so both players need internet access. The host's browser runs the authoritative game, and the guest only sees its own hand. Online games start with fresh intro decks, use the host's board settings, ignore the win/loss record, and end with a rematch option. Draw offers need the opponent's acceptance.
