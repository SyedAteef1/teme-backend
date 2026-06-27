import { ModerationService } from './moderation.service';

describe('ModerationService.checkText', () => {
  const svc = new ModerationService();

  it('passes ordinary tech chat', () => {
    expect(svc.checkText('wanna pair on a rust cli?').flagged).toBe(false);
  });

  it('flags prohibited content', () => {
    const v = svc.checkText('kill yourself');
    expect(v.flagged).toBe(true);
    expect(v.reason).toBe('prohibited_content');
  });

  it('flags character-spam', () => {
    expect(svc.checkText('a'.repeat(40)).flagged).toBe(true);
  });
});
