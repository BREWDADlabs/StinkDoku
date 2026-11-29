// Which way the iOS app may turn. The rule lives in native code (StinkDokuBridgeViewController in
// GameServicesPlugin.swift), which no browser test reaches, so this test reads the rule from the source.
// Checked on the simulator too: see docs/DEVICE_SUPPORT.md, Orientation.
import { describe, expect, it } from 'vitest';
import plugin from '../ios/App/App/GameServicesPlugin.swift?raw';

/** The body of the `supportedInterfaceOrientations` override. */
function orientationRule() {
  const start = plugin.indexOf('override var supportedInterfaceOrientations');
  expect(start, 'the override exists').toBeGreaterThan(-1);
  const open = plugin.indexOf('{', start);
  let depth = 0;
  for (let i = open; i < plugin.length; i += 1) {
    if (plugin[i] === '{') depth += 1;
    if (plugin[i] === '}' && (depth -= 1) === 0) return plugin.slice(open, i + 1);
  }
  throw new Error('unbalanced braces');
}

describe('iOS orientation', () => {
  it('every iPhone, the closed folding iPhone included, is held upright: no exception for a hinge', () => {
    const rule = orientationRule();
    expect(rule).toMatch(/case \.phone:\s*return \.portrait\b/);
    expect(rule).not.toMatch(/hinge/i);
  });

  it('a phone-sized scene also asks the system to lock its orientation, since a resizable scene may ignore the rule above', () => {
    // On the folding iPhone's closed screen the simulator turned the app sideways with only the rule above.
    expect(plugin).toMatch(/override var prefersInterfaceOrientationLocked: Bool/);
    expect(plugin).toMatch(/uprightBelow: CGFloat = 600/);
    expect(plugin).toMatch(/setNeedsUpdateOfPrefersInterfaceOrientationLocked\(\)/);
  });

  it('iPad on iPadOS before 15.4 is held upright: its sideways layout needs a screen height unit those versions lack', () => {
    const rule = orientationRule();
    expect(rule).toMatch(/case \.pad:\s*if #available\(iOS 15\.4, \*\) \{ return allowed \}\s*return \[\.portrait, \.portraitUpsideDown\]/);
  });
});
