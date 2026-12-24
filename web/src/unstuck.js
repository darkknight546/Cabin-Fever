// Stuck somewhere? Hold the button for it in the Y menu (vrmenu.js), or U on the keyboard, and in the end
// you're back in the middle of the cabin. It takes a good while, and the night goes on meanwhile, so that
// nobody gets away from anything with it. Let go, and it starts over.

export const HOLD = 20;     // seconds you have to hold it for
const SLACK = 0.4;          // ...and that it lets you off for in between: a hand is never quite still

export class Unstuck {
  /** @param ctx  the game: {level, player} */
  constructor(ctx) {
    this.ctx = ctx;
    this.held = 0;          // seconds so far
    this.off = 0;           // seconds since it was let go of
  }

  /** Only a match has a middle to put you in. (At the camp there's the button that takes you back to the fire.) */
  get offered() { return !!this.ctx.level?.middle; }

  get holding() { return this.held > 0; }
  get left() { return Math.max(0, HOLD - this.held); }

  /** Every frame. on: is it being held? True when it has been for long enough: off you go. */
  update(dt, on) {
    if (on && this.offered) { this.held += dt; this.off = 0; }
    else if (this.held && (!this.offered || (this.off += dt) > SLACK)) this.reset();
    if (this.held < HOLD) return false;
    this.reset();
    this._go();
    return true;
  }

  reset() { this.held = this.off = 0; }

  _go() {
    const { player, level } = this.ctx;
    player.fadeTo(1, 0.2);
    setTimeout(() => {
      if (this.ctx.level === level) player.teleport(level.middle);
      player.fadeTo(0, 0.6);
    }, 250);
  }
}
