import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from '../config/env.validation';

/**
 * Posts notifications to a Slack channel via chat.postMessage. No-op (and never throws into the
 * caller) when SLACK_BOT_TOKEN / SLACK_CHANNEL aren't configured, so it can't break signup.
 */
@Injectable()
export class SlackService {
  private readonly logger = new Logger(SlackService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  private prettyProvider(p: string): string {
    if (p === 'github') return 'GitHub';
    if (p === 'google') return 'Google';
    if (p === 'email') return 'Email';
    return p;
  }

  /** Fire-and-forget, richly-formatted "new signup" message. Call without awaiting. */
  notifySignup(opts: { email: string; displayName?: string; provider: string }): void {
    const token = this.config.get('SLACK_BOT_TOKEN', { infer: true });
    const channel = this.config.get('SLACK_CHANNEL', { infer: true });
    if (!token || !channel) return;

    const ts = Math.floor(Date.now() / 1000);
    const provider = this.prettyProvider(opts.provider);
    const name = opts.displayName?.trim() || '—';

    // Plain-text fallback (notifications, screen readers).
    const text = `🎉 New TEME signup — ${name} (${opts.email}) via ${provider}`;

    // Rich layout so it stands out from ordinary messages.
    const blocks = [
      {
        type: 'header',
        text: { type: 'plain_text', text: '🎉  New TEME Signup', emoji: true },
      },
      {
        type: 'section',
        fields: [
          { type: 'mrkdwn', text: `*Name*\n${name}` },
          { type: 'mrkdwn', text: `*Signed up via*\n${provider}` },
          { type: 'mrkdwn', text: `*Email*\n${opts.email}` },
          { type: 'mrkdwn', text: `*When*\n<!date^${ts}^{date_short_pretty} {time}|just now>` },
        ],
      },
      {
        type: 'context',
        elements: [{ type: 'mrkdwn', text: '🟢 TEME · a new developer joined the network' }],
      },
      { type: 'divider' },
    ];

    void fetch('https://slack.com/api/chat.postMessage', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${token}`,
        'content-type': 'application/json; charset=utf-8',
      },
      body: JSON.stringify({ channel, text, blocks, unfurl_links: false }),
    })
      .then(async (res) => {
        const json = (await res.json()) as { ok: boolean; error?: string };
        if (!json.ok) this.logger.error(`Slack notify failed: ${json.error}`);
      })
      .catch((e) => this.logger.error(`Slack notify failed: ${(e as Error).message}`));
  }
}
