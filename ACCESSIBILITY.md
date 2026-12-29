# Accessibility

We want everyone to be able to run a game's leaderboards with ScoreRoost, whether they use a mouse, a keyboard, a finger or a screen reader. We aren't there yet, so this page says what works and what doesn't.

It covers the app, the docs and the pages that ScoreRoost shows to players. A game that uses ScoreRoost is made by someone else, so please tell its developer about a barrier there.

## What we build for

- **Keyboard.** Buttons, fields, lists and the search work without a mouse. You can read a chart with the arrow keys. The app and the docs have a link that skips the menu.
- **Focus.** A blue ring shows where the keyboard is.
- **Size.** Buttons and fields have a target of at least 44 pixels in height. In the app's side menu, the lines are 36 pixels high when you use a mouse, and 40 in the list of views beside a page. Both are 44 on a touch screen.
- **Color.** A state has a word or a sign beside its color. Lines that a chart compares also have different dashes.
- **Contrast.** The text colors of the app and the docs have a contrast of at least 4.5 to 1 with the page behind them, by our own calculation. An option that is switched off is paler. In the high contrast mode of your system, a selected option gets an outline.
- **Motion.** If your system asks for less motion, movement in the app and the docs stops.
- **Screen readers.** Decorative icons are hidden from them, fields have names, and messages about what just happened are read out. The numbers of a chart are there as text too.
- **Type.** The app and the docs use Atkinson Hyperlegible, a typeface made for people with low vision.

## What's missing

- The app and the docs have a dark theme only. A board that you embed on a website can be light.
- The app and the docs are in English only.
- Nobody outside our team has checked ScoreRoost for accessibility, and we haven't tried every page with a screen reader.
- Only some of this is covered by automated tests, such as the contrast of embedded boards.
- Links inside a sentence are smaller than 44 pixels.

We make no claim that ScoreRoost meets WCAG or any other standard.

## Tell us about a barrier

A barrier is a bug. [Open an issue](https://github.com/Onitsoga-Labs/scoreroost/issues/new?template=bug.yml) or use the [contact form](https://scoreroost.com/contact), which needs no GitHub account. These details help:

- the page, and what you wanted to do there
- what got in the way
- your browser, and the screen reader or other tool that you use

You don't have to tell us anything about your health.
