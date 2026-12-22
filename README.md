# Subnet Rush

An arcade game that teaches IPv4 subnetting from zero. Built for CompTIA Network+ practice.

**Play it:** https://nikhilmath.github.io/subnet-rush/

![Subnet Rush: a level 2 question with two hints showing](screenshot.jpg)

## How to play

You get an IP address and prefix, such as `192.168.10.77/26`, and work out three things:

- the **network address** (first address in the block): `192.168.10.64`
- the **broadcast address** (last address in the block): `192.168.10.127`
- the number of **usable hosts**: `62`

Never seen a `/26` before? Pick **Start here** on the menu for five short lessons first.

- There is no timer. You have three lives, and only a wrong answer costs one.
- Miss a question and the game pauses to show the right answers, the subnet mask, the block size, the IP and mask in binary (network and host bits in different colours) and the method step by step.
- Press `H` for a hint. It halves the points for that question but never costs a life.
- Five correct answers move you up a level. Streaks and higher levels earn more points.

| Level | Prefixes | Notes |
| --- | --- | --- |
| 1 | /24 | Guided warm-up: one idea at a time |
| 2 | /25 to /26 | |
| 3 | /27 to /28 | |
| 4 | /29 to /30 | |
| 5 | /16 to /30 | Adds multiple-choice "which subnet is this host in?" |

**Practice mode** has no lives: choose any prefix from /16 to /30 and drill it.

At game over you get your score, best streak, most-missed prefixes and a **Copy my score** button. High scores are kept in your browser.

### Keyboard

`Tab` moves between boxes, `Enter` submits, `H` shows a hint, `1` to `4` pick a multiple-choice answer.

## Run it locally

No build step and no dependencies: open `index.html` in a browser.

## Tests

The subnet math lives in `subnet.js` and is tested for every prefix from /16 to /30 (needs Node 18 or newer):

```bash
node --test
```

## Files

- `index.html`: page structure and lesson text
- `style.css`: look and feel
- `game.js`: screens, levels, scoring
- `subnet.js`: all subnet math, explanations and hints
- `tests/subnet.test.js`: automated tests
