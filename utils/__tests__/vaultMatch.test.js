import { cleanMatchCode, canApprove, approveExtra, afterRefusal, cardWords } from '../vaultMatch';

// The number on the browser: an approval comes from someone LOOKING at the
// browser that asked. These are the card's rules without a Modal or Face ID.
describe('cleanMatchCode', () => {
  it('keeps digits, two at most, whatever the keyboard sent', () => {
    expect(cleanMatchCode('47')).toBe('47');
    expect(cleanMatchCode(' 4 7 ')).toBe('47');
    expect(cleanMatchCode('4a7')).toBe('47');
    expect(cleanMatchCode('4712')).toBe('47');
    expect(cleanMatchCode('4')).toBe('4');
    expect(cleanMatchCode(null)).toBe('');
    expect(cleanMatchCode(undefined)).toBe('');
  });
});

describe('canApprove', () => {
  it('with a number to match, only once both digits are in', () => {
    expect(canApprove({ needsCode: true, code: '' })).toBe(false);
    expect(canApprove({ needsCode: true, code: '4' })).toBe(false);
    expect(canApprove({ needsCode: true, code: '47' })).toBe(true);
  });

  it('a request that carries no number approves as it always did', () => {
    expect(canApprove({ needsCode: false, code: '' })).toBe(true);
    expect(canApprove({})).toBe(true);
  });

  it('never while an approval is already on its way', () => {
    expect(canApprove({ needsCode: true, code: '47', busy: true })).toBe(false);
    expect(canApprove({ needsCode: false, busy: true })).toBe(false);
  });
});

describe('approveExtra', () => {
  it('sends the number only when there is one to match', () => {
    expect(approveExtra({ needsCode: true, code: '47' })).toEqual({ code: '47' });
    expect(approveExtra({ needsCode: false, code: '47' })).toEqual({});
    expect(approveExtra()).toEqual({});
  });
});

describe('afterRefusal', () => {
  it('a wrong number with a try left keeps the card open and says so', () => {
    const r = afterRefusal({ success: false, error: 'WRONG_CODE', attemptsLeft: 1, message: 'That is not the number on the browser. 1 more try.' });
    expect(r).toEqual({ keepOpen: true, note: 'That is not the number on the browser. 1 more try.' });
  });

  it('the last wrong number closes it — the pond has refused the request', () => {
    const r = afterRefusal({ success: false, error: 'WRONG_CODE', attemptsLeft: 0, message: 'That was not the number on the browser. The request has been refused.' });
    expect(r.keepOpen).toBe(false);
    expect(r.note).toMatch(/has been refused/);
  });

  it('anything else closes it with whatever the pond said, or a sentence of our own', () => {
    expect(afterRefusal({ success: false, message: 'Request expired' })).toEqual({ keepOpen: false, note: 'Request expired' });
    expect(afterRefusal({}).keepOpen).toBe(false);
    expect(afterRefusal(null).note).toMatch(/expired/);
  });
});

describe('cardWords', () => {
  it('asks for the number when the pond says there is one', () => {
    const w = cardWords({ needsCode: true, browser: 'Chrome' });
    expect(w.sub).toMatch(/Type the number it is showing/);
    expect(w.caution).toBe('');
  });

  it('warns when a browser could have shown a number and did not', () => {
    const w = cardWords({ needsCode: false, noCode: true });
    expect(w.sub).not.toMatch(/number/);
    expect(w.caution).toMatch(/did not show a number/);
  });

  it('says nothing new on a pond that predates all this', () => {
    expect(cardWords({ browser: 'Chrome' })).toEqual({ sub: 'A browser is asking to open your password vault.', caution: '' });
    expect(cardWords(null).caution).toBe('');
  });
});
