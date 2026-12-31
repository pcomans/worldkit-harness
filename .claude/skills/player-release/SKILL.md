---
name: player-release
description: Release a new version of the Worldkit player, in the browser or as the Mac app, for the world that is already live. Use when asked to ship, publish or deploy the player, the web build or the app.
---

# Player release

You have the player. The world is built and published by someone else.
The two meet at the public channel, which names the world release that every
player opens. A player release takes that world as it finds it: it builds,
publishes and rolls back no world. When you seem to need one of those, you
have a finding for whoever has the world, not a next step.

They are apart because they move at different speeds. A player builds in
minutes, a world in hours and often on another machine. Neither should wait
for the other, and a fault in one should not be patched in the other.

## Does it open the live world?

This decides everything else, so find it out first: open the public channel
with the player you mean to release. The native player answers soonest. Only a
phone refuses a world for lacking small maps.

**It refuses the world.** Main can hold a player that needs something the live
world does not have yet. Released, it would stop the game for everyone. Hold it
until such a world is live, or release your fix alone on top of the player that
is live now. Tell whoever has the world what is missing, by name.

**It opens, and then crashes or crawls.** Find out which side it is before
changing anything. If the live player fails in the live world too, look at the
world before the player. If it is the world, hand over the measurement: which
tiles, how heavy, and what fills them. An iPhone once crashed because of street
curbs drawn in tiles kilometres away. No change to the player would have been
the right fix.

## A release is done when

- [ ] The code is reviewed and on main, or the branch it came from is named.
- [ ] The build that goes out opened the live world and was played. For the web
      player, play it in a desktop browser and compare frame times with the
      player it replaces. The Mac app goes out by itself once it is on main,
      so play it on a Mac before that.
- [ ] For the web player, [`tools/play-web.mjs`](../../../tools/play-web.mjs) passes. It
      stores too-bright light as infinity, as a phone's chip may: a world that was
      right on every Mac turned black on an iPhone half a minute into play.
- [ ] A change to light, sky or shaders was looked at on an iPhone for a minute, without
      touching a setting, and once straight into the sun. Chips differ there in ways a Mac does not show.
- [ ] The published files hold no path of the machine that built them.
- [ ] The public address serves the new player, and the rest of the site is as
      it was.
- [ ] The report names the commit, the world release it was tested with, how to
      go back, and what was not tested.

Otherwise phone profiling is optional. If a permission is missing, say which box stays open.

## Good to know

- [The player's README](../../../player/README.md) has the build and its
  settings, [SAFARI.md](../../../docs/SAFARI.md) how to measure and debug on an
  iPhone, and [PUBLISHING.md](../../../docs/PUBLISHING.md) the Mac app's release
  and what the channel holds.
- The Mac app releases itself: once main is mirrored to the public repository,
  the workflow there builds every player change, and its launch check keeps back
  one that cannot open the live world until it can. Nobody holds it or starts
  it. Every release costs people a download, so land in the player what the app
  itself needs. The rest of this list is about the browser player.
- The website is not deployed from Git, and several people publish to it. A
  deployment replaces the whole site, so start from the files and the settings
  file of the one that is live at that moment and change only the player's.
- `/play` needs the header `Cross-Origin-Opener-Policy: same-origin`. Without it
  an iPhone can count two pages' memory as one.
- The browser player's folders are named by what is in them, and the site's settings let
  browsers keep them for a year: `/play/(program|files)-(.*)` needs the header
  `Cache-Control: public, max-age=31536000, immutable`, and the settings' rule for
  everything else must leave them out. Never change a file inside
  such a folder. Leave the folders of the release before in place, for pages that are
  still open, and remove older ones.
- Publish the new folders first, with the page unchanged. Put the new `index.html`
  live in a second deployment, once every file of the new folders answers 200 on the
  live address. For some seconds after a deployment a server can give the new page and
  not yet its files, and the header above applies to that 404 as well: a browser that
  gets one keeps it for a year, and the player cannot start there until the next release.
- Check a preview deployment first. Uploading a file through a raw API call has
  corrupted the program before; a preview deployment of the same files did not.
- Going back is an older deployment of the site. Check that it opens the world
  that is live now.
