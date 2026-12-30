# Mobile dock checklist

Use this before calling a phone layout done. The game shell is pinned to the viewport, and the dock has to stay fully visible.

## Safari on iPhone

1. Open a live round at 390×844.
2. Confirm the primary action sits above the home indicator and is fully tappable.
3. Focus a text field so the keyboard opens. The dock must stay above the keyboard, or the page must scroll the action into view.
4. Dismiss the keyboard. The dock returns to the bottom of the visible screen, not below it.
5. Rotate to landscape and back. The dock stays inside the visible area.

## Chrome on Android

1. Open the same round.
2. Confirm the primary action is fully visible above the system gesture bar.
3. Open the keyboard. The action stays reachable.
4. Close the keyboard and confirm the dock is still fully on screen.

## Pass rule

The bottom edge of `.phase-dock` is less than or equal to `window.innerHeight`, and the primary button is not clipped.
