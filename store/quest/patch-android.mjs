#!/usr/bin/env node
// Applies the Meta Horizon Store edits to the Android project that Bubblewrap generates.
//
//   node store/quest/patch-android.mjs <bubblewrap project dir>
//
// Bubblewrap (@meta-quest/bubblewrap-cli 1.24.1) writes a project that Meta's own PWA guide says to
// edit by hand before building, and its Android manifest lacks entries the store's upload checks ask
// for. This does those edits, and is safe to run again. Each edit must find what it expects, so a
// changed Bubblewrap template stops the build here instead of producing an app the store rejects.
//
// Sources: Meta "Package a PWA" (targetSdk 34, jcenter -> mavenCentral) and Meta "Mobile manifest
// requirements" (supportedDevices, installLocation, head tracking, excludeFromRecents, SDK levels),
// and VRC.Quest.Input.7 (hand tracking).
import { readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const dir = resolve(process.argv[2] ?? '.');
const SDK = 34; // Meta: apps created since March 1, 2026 must target SDK 34
const DEVICES = 'quest2|questpro|quest3|quest3s';

async function edit(file, steps) {
  const path = join(dir, file);
  let text = await readFile(path, 'utf8');
  for (const [name, isDone, apply] of steps) {
    if (isDone(text)) continue;
    const next = apply(text);
    if (next === text || !isDone(next)) throw new Error(`${file}: could not apply "${name}"; has the Bubblewrap template changed?`);
    text = next;
    console.log(`${file}: ${name}`);
  }
  await writeFile(path, text);
}

await edit('build.gradle', [
  ['use mavenCentral() instead of the retired jcenter()',
    (t) => !/\bjcenter\(\)/.test(t),
    (t) => t.replace(/\bjcenter\(\)/g, 'mavenCentral()')],
]);

await edit('app/build.gradle', [
  [`compileSdkVersion ${SDK}`,
    (t) => new RegExp(`compileSdkVersion ${SDK}\\b`).test(t) && !/compileSdkVersion (?!34\b)\d+/.test(t),
    (t) => t.replace(/compileSdkVersion \d+/g, `compileSdkVersion ${SDK}`)],
  [`targetSdkVersion ${SDK}`,
    (t) => new RegExp(`targetSdkVersion ${SDK}\\b`).test(t) && !/targetSdkVersion (?!34\b)\d+/.test(t),
    (t) => t.replace(/([ \t]*)targetSdkVersion \d+/g, `$1//noinspection ExpiredTargetSdkVersion\n$1targetSdkVersion ${SDK}`)],
  // Every Quest runs 64-bit ARM; the Horizon libraries also ship x86 and 32-bit copies (about 4 MB).
  ['native code for 64-bit ARM only',
    (t) => /abiFilters\s+'arm64-v8a'/.test(t),
    (t) => t.replace(/(\n([ \t]*)defaultConfig\s*\{[ \t]*\r?\n)/, "$1$2    ndk { abiFilters 'arm64-v8a' }\n")],
]);

await edit('app/src/main/AndroidManifest.xml', [
  ['installLocation="auto"',
    (t) => /<manifest[^>]*android:installLocation="auto"/.test(t),
    (t) => t.replace(/<manifest\b/, '<manifest android:installLocation="auto"')],
  ['head tracking required (immersive app)',
    (t) => /android:name="android\.hardware\.vr\.headtracking"\s+android:required="true"/.test(t),
    (t) => t.replace(/(android:name="android\.hardware\.vr\.headtracking"\s+android:required=)"false"/, '$1"true"')],
  ['com.oculus.supportedDevices',
    (t) => t.includes('com.oculus.supportedDevices'),
    (t) => t.replace(/(<application\b[^>]*>)/, `$1\n        <meta-data android:name="com.oculus.supportedDevices" android:value="${DEVICES}" />`)],
  ['launcher activity excluded from recents',
    (t) => /<activity android:name="LauncherActivity"[^>]*android:excludeFromRecents="true"/.test(t),
    (t) => t.replace(/<activity android:name="LauncherActivity"/, '<activity android:name="LauncherActivity"\n            android:excludeFromRecents="true"')],
  // enableNotifications stays on in twa-manifest.json because it also switches on the service that
  // carries the headset's microphone prompt, but the game never sends notifications, and the store
  // asks apps to declare only the permissions they use.
  ['no notifications permission (the game sends none)',
    (t) => !t.includes('android.permission.POST_NOTIFICATIONS'),
    (t) => t.replace(/[ \t]*<uses-permission android:name="android\.permission\.POST_NOTIFICATIONS"\s*\/>[ \t]*\r?\n?/, '')],
  // The game needs controllers (you grip to climb and swing), so the app must not tell the headset
  // it supports hands. An app that declares hand tracking is reviewed as one that works when the
  // player puts the controllers down (VRC.Quest.Input.7); without these two entries the game only
  // ever sees controllers. Bubblewrap's Quest template adds both.
  ['controllers only: no hand tracking permission',
    (t) => !t.includes('com.oculus.permission.HAND_TRACKING'),
    (t) => t.replace(/[ \t]*<uses-permission android:name="com\.oculus\.permission\.HAND_TRACKING"\s*\/>[ \t]*\r?\n?/, '')],
  ['controllers only: no hand tracking feature',
    (t) => !t.includes('oculus.software.handtracking'),
    (t) => t.replace(/[ \t]*<uses-feature\s+android:name="oculus\.software\.handtracking"\s+android:required="false"\s*\/>[ \t]*\r?\n?/, '')],
]);

console.log('Android project ready for the Meta Horizon Store.');
