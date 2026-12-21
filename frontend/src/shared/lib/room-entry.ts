import type { ConsentState, JoinedMeeting, ParticipantRole } from '@/shared/api/meetings';

/**
 * С чем пользователь входит в комнату: передается из лобби через state навигации.
 * Сведения о встрече и id участника берутся из ответа POST /join/{invite_code}; токен LiveKit
 * в state не передается: комната всегда запрашивает свежий (rejoin / вход организатора).
 */
export interface RoomEntry {
  role: ParticipantRole;
  displayName: string;
  consent: ConsentState;
  cameraOn: boolean;
  micOn: boolean;
  inviteCode?: string;
  /** Версия уведомления, показанного гостю в лобби. */
  noticeVersion?: string;
  /** id участника из JoinResult: по нему комната отличает себя в списке участников */
  participantId?: string;
  /** Встреча из JoinResult: гость не может запросить GET /meetings/{id} (он только для владельца) */
  meeting?: JoinedMeeting;
}

export function readRoomEntry(state: unknown): RoomEntry | null {
  if (typeof state !== 'object' || state === null) return null;
  const s = state as Partial<RoomEntry>;
  if ((s.role !== 'guest' && s.role !== 'organizer') || typeof s.displayName !== 'string') {
    return null;
  }
  return {
    role: s.role,
    displayName: s.displayName,
    consent: s.consent ?? 'not_required',
    cameraOn: s.cameraOn ?? true,
    micOn: s.micOn ?? true,
    inviteCode: s.inviteCode,
    noticeVersion: s.noticeVersion,
    participantId: s.participantId,
    meeting: s.meeting,
  };
}
