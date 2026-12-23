// Has a newer version of the game been put on the website since this page was opened? The page stays
// open while the headset sleeps, so it can be days old, and players only meet if they all have the
// same version. (The website says which version it has in version.json, written by
// store/build-site.mjs. Anywhere else there is no such file, and this never finds anything newer.)

export class Version {
  /** @param get  () => what's in version.json just now: {build}, or anything else if there is none */
  constructor(get = ask) {
    this.get = get;
    this.build = null; // the one this page is running
    this.ready = this._look().then((b) => { this.build = b; });
  }

  async _look() {
    try {
      const { build } = await this.get();
      return typeof build === 'string' && build ? build : null;
    } catch { return null; }
  }

  /** Is there a newer one than this page is running? (No, if the website can't be asked.) */
  async outdated() {
    await this.ready;
    const now = await this._look();
    if (now && !this.build) this.build = now; // (the first time it couldn't be asked)
    return !!now && now !== this.build;
  }
}

async function ask() {
  const answer = await fetch('version.json', { cache: 'no-store' });
  return answer.ok ? answer.json() : {};
}
