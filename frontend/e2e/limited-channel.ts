import { expect, type CDPSession, type Page, type TestInfo } from '@playwright/test';

async function mediaCounters(page: Page) {
  return page.evaluate(async () => {
    const pcs = (window as unknown as { __pcs: RTCPeerConnection[] }).__pcs;
    let frames = 0;
    let audioBytes = 0;
    let videoBytes = 0;
    let lost = 0;
    let rtt: number | null = null;
    for (const pc of pcs) {
      const stats = await pc.getStats();
      stats.forEach((s) => {
        if (s.type === 'inbound-rtp') {
          lost += s.packetsLost ?? 0;
          if (s.kind === 'video') {
            frames += s.framesDecoded ?? 0;
            videoBytes += s.bytesReceived ?? 0;
          } else if (s.kind === 'audio') audioBytes += s.bytesReceived ?? 0;
        }
        if (s.type === 'transport') {
          const pair = stats.get(s.selectedCandidatePairId);
          if (typeof pair?.currentRoundTripTime === 'number') {
            rtt = Math.max(rtt ?? 0, pair.currentRoundTripTime);
          }
        }
      });
    }
    return { time: Date.now(), frames, audioBytes, videoBytes, lost, rtt };
  });
}

/** Пустой urlPattern распространяет правило Chromium также на P2P-соединения. */
export async function prepareChannel(page: Page) {
  const session = await page.context().newCDPSession(page);
  await session.send('Network.enable');
  await session.send('Network.emulateNetworkConditionsByRule', {
    offline: false,
    matchedNetworkConditions: [
      { urlPattern: '', latency: 0, downloadThroughput: -1, uploadThroughput: -1 },
    ],
  });
  return session;
}

export async function checkLimitedChannel(pages: Page[], sessions: CDPSession[], info: TestInfo) {
  const samples: { phase: string; counters: Awaited<ReturnType<typeof mediaCounters>>[] }[] = [];
  const rule = {
    urlPattern: '',
    latency: 100,
    downloadThroughput: 125000,
    uploadThroughput: 125000,
    packetLoss: 1,
  };
  try {
    for (const [phase, intervals] of [
      ['baseline', 12],
      ['limited', 12],
      ['recovery', 6],
    ] as const) {
      if (phase !== 'baseline')
        await Promise.all(
          sessions.map((session) =>
            session.send('Network.emulateNetworkConditionsByRule', {
              offline: false,
              matchedNetworkConditions: phase === 'limited' ? [rule] : [],
            }),
          ),
        );
      const start = await Promise.all(pages.map(mediaCounters));
      samples.push({ phase, counters: start });
      for (let i = 0; i < intervals; i++) {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        const counters = await Promise.all(pages.map(mediaCounters));
        samples.push({ phase, counters });
        if (i === intervals - 1) {
          counters.forEach((end, index) => {
            expect(end.frames).toBeGreaterThan(start[index]!.frames);
            expect(end.audioBytes).toBeGreaterThan(start[index]!.audioBytes);
          });
        }
      }
    }
    for (const index of pages.keys()) {
      const differences = (phase: string) => {
        const readings = samples.filter((s) => s.phase === phase).map((s) => s.counters[index]!);
        return {
          loss: readings.at(-1)!.lost - readings[0]!.lost,
          rtt: Math.max(...readings.map((r) => r.rtt ?? 0)),
        };
      };
      const baseline = differences('baseline');
      const limited = differences('limited');
      expect(
        limited.loss > baseline.loss || limited.rtt >= baseline.rtt + 0.05,
        'Ограничение должно проявиться в потерях RTP или росте RTT минимум на 50 мс',
      ).toBe(true);
    }
  } finally {
    await info.attach('webrtc-channel.json', {
      contentType: 'application/json',
      body: JSON.stringify({ rule, samples }),
    });
    await Promise.all(sessions.map((session) => session.detach()));
  }
}
