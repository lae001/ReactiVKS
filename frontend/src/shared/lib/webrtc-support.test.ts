import { describeWebRtcProblem, isWebRtcSupported } from './webrtc-support';

describe('проверка поддержки WebRTC', () => {
  const ok = { peerConnection: true, getUserMedia: true, secureContext: true };

  it('все есть – проблем нет', () => {
    expect(isWebRtcSupported(ok)).toBe(true);
    expect(describeWebRtcProblem(ok)).toBeNull();
  });

  it('без HTTPS – подсказка про https', () => {
    expect(describeWebRtcProblem({ ...ok, secureContext: false })).toMatch(/https/);
  });

  it('нет RTCPeerConnection – объясняем ограничение WebRTC даже при недоступной камере', () => {
    expect(describeWebRtcProblem({ ...ok, peerConnection: false, getUserMedia: false })).toMatch(
      /WebRTC.*Safari.*режиме блокировки/,
    );
  });

  it('при наличии WebRTC отсутствие getUserMedia объясняем отдельно', () => {
    expect(describeWebRtcProblem({ ...ok, getUserMedia: false })).toMatch(/камере и микрофону/);
  });
});
