/**
 * Font-stack tests: segmentation, resolution and per-font shadow offsets.
 *
 * The contract these pin down is the vanilla split-shadow rule: ASCII glyphs come
 * from the bitmap sheet and get a 1px shadow, while Unicode glyphs (Unifont) get
 * 0.5px. That only works if a single styled run is split into one span per font,
 * so most assertions are about the span boundaries and inline style values —
 * the DOM projection is what the UI package is responsible for; the actual
 * glyphs are the renderer's job.
 */

import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { installDom, type FakeDocument, type FakeElement } from './dom-shim.ts';
import {
  VANILLA_FONT_STACK,
  cls,
  resolveFont,
  runsToFragment,
  segmentByFont,
  textElement,
  textToFragment,
  type FontSpec,
  type FontStack,
  type UiEnvironment,
} from '../src/index.ts';

let dom: FakeDocument;
let restore: () => void;

before(() => {
  const installed = installDom();
  dom = installed.document;
  restore = installed.restore;
});

after(() => restore());

/** The shim is structurally DOM-like but not nominally `Document`. */
function asDocument(value: unknown): Document {
  return value as Document;
}

/** A stack distinct from the vanilla one, so assertions prove the plumbing. */
function testStack(): FontStack {
  const ascii: FontSpec = {
    id: 'test:ascii',
    family: '"Minecraft", ui-monospace, monospace',
    matches: (codePoint) => codePoint < 0x80,
    shadow: 1,
  };
  const unicode: FontSpec = {
    id: 'test:unicode',
    family: '"Unifont", monospace',
    shadow: 0.5,
  };
  return { fonts: [ascii, unicode] };
}

/** Direct element children, as the fake DOM returns them. */
function spansOf(root: HTMLElement | DocumentFragment): FakeElement[] {
  return Array.from(root.children as ArrayLike<Element>) as unknown as FakeElement[];
}

/** Render a component with a given font option, using the fake document. */
function render(component: Parameters<typeof textElement>[0], options = {}): HTMLElement {
  return textElement(component, { document: asDocument(dom), ...options });
}

describe('segmentByFont', () => {
  it('splits mixed ASCII/CJK text into same-font runs, in order', () => {
    const segments = segmentByFont(VANILLA_FONT_STACK, 'TNT矿车');
    assert.deepEqual(
      segments.map((segment) => segment.text),
      ['TNT', '矿车'],
    );
    assert.deepEqual(
      segments.map((segment) => segment.font.id),
      ['ascii', 'unicode'],
    );
    // The offset is the point of the split: crisp bitmap shadow vs thin Unifont.
    assert.deepEqual(
      segments.map((segment) => segment.font.shadow),
      [1, 0.5],
    );
  });

  it('keeps interleaved runs in text order', () => {
    const segments = segmentByFont(VANILLA_FONT_STACK, 'A矿B车');
    assert.deepEqual(
      segments.map((segment) => segment.text),
      ['A', '矿', 'B', '车'],
    );
    assert.deepEqual(
      segments.map((segment) => segment.font.id),
      ['ascii', 'unicode', 'ascii', 'unicode'],
    );
  });

  it('returns a single run for single-script text', () => {
    const ascii = segmentByFont(VANILLA_FONT_STACK, 'TNT');
    assert.equal(ascii.length, 1);
    assert.equal(ascii[0].text, 'TNT');
    assert.equal(ascii[0].font.id, 'ascii');

    const cjk = segmentByFont(VANILLA_FONT_STACK, '矿车');
    assert.equal(cjk.length, 1);
    assert.equal(cjk[0].text, '矿车');
    assert.equal(cjk[0].font.id, 'unicode');
  });

  it('keeps astral code points whole and hands them to the Unicode font', () => {
    const segments = segmentByFont(VANILLA_FONT_STACK, 'A\u{1F600}B');
    assert.deepEqual(
      segments.map((segment) => segment.text),
      ['A', '\u{1F600}', 'B'],
    );
    assert.equal(segments[1].font.id, 'unicode');
  });

  it('returns no runs for empty text', () => {
    assert.deepEqual(segmentByFont(VANILLA_FONT_STACK, ''), []);
  });
});

describe('resolveFont', () => {
  it('honours stack order: the first matching spec wins', () => {
    const first: FontSpec = { id: 'first', family: 'a', matches: () => true };
    const second: FontSpec = { id: 'second', family: 'b', matches: () => true };
    assert.equal(resolveFont({ fonts: [first, second] }, 0x41).id, 'first');
  });

  it('skips specs whose matches rejects the code point', () => {
    const narrow: FontSpec = { id: 'narrow', family: 'a', matches: (cp) => cp < 0x80 };
    const wide: FontSpec = { id: 'wide', family: 'b', matches: (cp) => cp < 0x1000 };
    assert.equal(resolveFont({ fonts: [narrow, wide] }, 0x41).id, 'narrow');
    assert.equal(resolveFont({ fonts: [narrow, wide] }, 0x77ff).id, 'wide');
  });

  it('uses the explicit fallback when nothing claims the code point', () => {
    const picky: FontSpec = { id: 'picky', family: 'a', matches: () => false };
    const fallback: FontSpec = { id: 'fallback', family: 'b', shadow: 0.5 };
    assert.equal(resolveFont({ fonts: [picky], fallback }, 0x77ff).id, 'fallback');
  });

  it('defaults to the last spec when no fallback is given', () => {
    const picky: FontSpec = { id: 'picky', family: 'a', matches: () => false };
    const last: FontSpec = { id: 'last', family: 'b' };
    assert.equal(resolveFont({ fonts: [picky, last] }, 0x77ff).id, 'last');
  });

  it('routes ASCII to the ascii face and everything else to unicode in the default stack', () => {
    assert.equal(resolveFont(VANILLA_FONT_STACK, 'A'.codePointAt(0)!).id, 'ascii');
    assert.equal(resolveFont(VANILLA_FONT_STACK, '~'.codePointAt(0)!).id, 'ascii');
    assert.equal(resolveFont(VANILLA_FONT_STACK, '矿'.codePointAt(0)!).id, 'unicode');
    assert.equal(resolveFont(VANILLA_FONT_STACK, 0x1f600).id, 'unicode');
  });
});

describe('textElement with a font stack', () => {
  it('emits one span per font with the matching family and shadow offset', () => {
    const stack = testStack();
    const el = render({ text: 'TNT矿车' }, { fonts: stack });
    const spans = spansOf(el);

    assert.equal(spans.length, 2);
    assert.equal(spans[0].textContent, 'TNT');
    assert.equal(spans[0].style.fontFamily, '"Minecraft", ui-monospace, monospace');
    assert.equal(spans[0].style.textShadow, '1px 1px var(--if-shadow)');
    assert.ok(spans[0].className.includes(cls('text')));

    assert.equal(spans[1].textContent, '矿车');
    assert.equal(spans[1].style.fontFamily, '"Unifont", monospace');
    assert.equal(spans[1].style.textShadow, '0.5px 0.5px var(--if-shadow)');
  });

  it('applies the run style to every segment of that run', () => {
    const stack = testStack();
    const el = render({ text: 'TNT矿车', color: 'red', bold: true }, { fonts: stack });
    const spans = spansOf(el);
    assert.equal(spans.length, 2);
    for (const span of spans) {
      assert.equal(span.style.color, '#ff5555');
      assert.equal(span.style.fontWeight, 'bold');
    }
  });

  it('scales a segment only when its spec overrides the default scale', () => {
    const scaled: FontStack = {
      fonts: [
        { id: 'big', family: '"Big"', matches: (cp) => cp < 0x80, shadow: 1, scale: 2 },
        { id: 'normal', family: '"Normal"', shadow: 0.5 },
      ],
    };
    const spans = spansOf(render({ text: 'A矿' }, { fonts: scaled }));
    assert.equal(spans[0].style.fontSize, 'calc(2 * 1em)');
    // scale 1 (implicit) must not write a font-size declaration at all.
    assert.equal(spans[1].style.fontSize, undefined);
  });

  it('writes no text-shadow at all in plain (`shadow: false`) mode', () => {
    const el = render({ text: 'TNT矿车' }, { fonts: testStack(), shadow: false });
    const spans = spansOf(el);
    assert.equal(spans.length, 2);
    for (const span of spans) {
      assert.equal(span.style.textShadow, undefined);
      assert.ok(span.className.includes(cls('text-plain')));
      assert.ok(span.className.includes(cls('text')), 'the base class stays for the CSS rules');
    }
  });

  it('segments runs rendered through textToFragment/runsToFragment too', () => {
    const stack = testStack();
    const component = textToFragment({ text: 'TNT矿车', color: 'blue' }, { fonts: stack, document: asDocument(dom) });
    const host = dom.createElement('div') as unknown as HTMLElement;
    host.append(component as unknown as Node);
    assert.equal(spansOf(host).length, 2);

    const fragment = runsToFragment([{ text: 'TNT' }, { text: '矿车', color: 'gold' }], {
      fonts: stack,
      document: asDocument(dom),
    });
    const host2 = dom.createElement('div') as unknown as HTMLElement;
    host2.append(fragment as unknown as Node);
    const spans = spansOf(host2);
    assert.equal(spans.length, 2);
    assert.equal(spans[1].style.color, '#ffaa00');
    assert.equal(spans[1].style.textShadow, '0.5px 0.5px var(--if-shadow)');
  });
});

describe('default stack', () => {
  it('is used when no `fonts` option is given, matching VANILLA_FONT_STACK exactly', () => {
    const implicit = spansOf(render({ text: 'TNT矿车' }));
    const explicit = spansOf(render({ text: 'TNT矿车' }, { fonts: VANILLA_FONT_STACK }));

    assert.equal(implicit.length, 2);
    assert.equal(implicit.length, explicit.length);
    for (let index = 0; index < implicit.length; index++) {
      assert.equal(implicit[index].textContent, explicit[index].textContent);
      assert.equal(implicit[index].dataset.font, explicit[index].dataset.font);
      assert.equal(implicit[index].className, explicit[index].className);
    }
    // The built-in faces are CSS-only: the span carries `data-font` and nothing
    // else, so `.if-text[data-font=...]` owns the family and the shadow offset.
    assert.equal(implicit[0].dataset.font, 'ascii');
    assert.equal(implicit[1].dataset.font, 'unicode');
    assert.equal(implicit[0].style.fontFamily, undefined, 'no inline family');
    assert.equal(implicit[0].style.textShadow, undefined, 'no inline shadow');
    assert.equal(implicit[1].style.textShadow, undefined, 'no inline shadow');
  });

  it('leaves single-script ASCII text as one span, as before fonts existed', () => {
    const spans = spansOf(render({ text: 'Hi' }));
    assert.equal(spans.length, 1);
    assert.equal(spans[0].textContent, 'Hi');
    assert.ok(spans[0].className.includes(cls('text')));
    assert.equal(spans[0].style.color, undefined);
    assert.equal(spans[0].style.fontWeight, undefined);
  });

  it('is carried by UiEnvironment.fonts as an optional, additive field', () => {
    const stack = testStack();
    const environment: UiEnvironment = { fonts: stack };
    assert.equal(environment.fonts, stack);
    // Environments written before font stacks existed still type-check.
    const legacy: UiEnvironment = { scale: 2 };
    assert.equal(legacy.fonts, undefined);
  });
});
