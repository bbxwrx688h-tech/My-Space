import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DateTime } from 'luxon';
import { Meeting, Person } from '../../../shared/model';
import { meetingChangeBody } from '../../../shared/contracts/meeting';
import { errors } from '../../common/errors';
import { NotificationService } from '../../common/notifications/notification.service';
import { messages } from '../../common/notifications/messages';
import { transaction } from '../../db/connection';
import { zone } from '../../../shared/time';
import { parse } from '../../common/validation/parse';
import { interval, meetingSelect } from './domain/schedule';
import { requireReview } from './domain/review';
import { visibleConflicts } from './domain/visibility';
import { invalidateMeetingRequests, notifyInvitees } from './domain/changes';
import {
  assertNoHolds,
  insertMeetings,
  makeBookingRequest,
  withRequestExpiry,
} from './domain/requests';

/** Applies meeting creation, edits and cancellations inside a single transaction. */
@Injectable()
export class MeetingChangeService {
  constructor(private readonly notifications: NotificationService) {}

  async apply(requester: Person, body: unknown) {
    const { change, token } = parse(meetingChangeBody, body);
    return transaction(async (db) => {
      return withRequestExpiry(db, async () => {
        // Every write for this room takes the same lock, even when the room is empty.
        const room = await db.query('SELECT site,name FROM rooms WHERE id=$1 FOR UPDATE', [
          change.roomId,
        ]);
        if (!room.rowCount) throw new NotFoundException('חדר הישיבות לא נמצא');
        // Read the role again inside the transaction in case an admin changed it
        // after this request's session was authenticated.
        const actor = (
          await db.query<Person>('SELECT * FROM people WHERE id=$1 FOR SHARE', [requester.id])
        ).rows[0];
        // Legacy direct creation must not bypass the new approval requirements.
        if (change.action === 'create' && actor.role === 'user')
          throw new ForbiddenException('נדרש אישור להזמנת חדר הישיבות');
        const original =
          change.action === 'create'
            ? undefined
            : (
                await db.query<Meeting>(meetingSelect + ' WHERE m.id=$1 FOR SHARE OF p', [
                  change.meetingId,
                ])
              ).rows[0];
        if (change.action !== 'create') {
          if (!original) throw new NotFoundException('הפגישה אינה קיימת');
          if (change.action === 'cancel' && original.roomId !== change.roomId)
            throw new ConflictException('חדר הפגישה השתנה. יש לפתוח אותה מחדש.');
          if (original.organizerId !== actor.id && actor.role !== 'boss' && actor.role !== 'admin')
            throw new ForbiddenException('אין הרשאה לשנות את הפגישה');
          if (actor.role === 'user' && change.action !== 'cancel')
            throw new ForbiddenException('לא ניתן לשנות פגישה בתפקיד הנוכחי');
          const organizer = await db.query('SELECT supervisor_id FROM people WHERE id=$1', [
            original.organizerId,
          ]);
          if (
            actor.role === 'boss' &&
            original.organizerId !== actor.id &&
            (original.role !== 'manager' || organizer.rows[0]?.supervisor_id !== actor.id)
          )
            throw new ForbiddenException('אין הרשאה לשנות את הפגישה');
          if (original.version !== change.version)
            throw new ConflictException('פרטי הפגישה השתנו. יש לפתוח אותה מחדש.');
          if (new Date(original.end).getTime() <= Date.now())
            throw new BadRequestException('הפגישה כבר הסתיימה');
        }

        const ownerRole =
          original?.role === 'manager' && actor.role !== 'admin' ? 'manager' : actor.role;
        const times =
          change.action === 'cancel'
            ? null
            : interval(change, ownerRole, undefined, original?.start);
        if (
          change.action === 'edit' &&
          change.scope === 'following' &&
          (!original?.seriesId || (actor.role !== 'boss' && actor.role !== 'admin'))
        )
          throw new ForbiddenException('אין הרשאה לערוך את הפגישות הבאות בסדרה');
        const targets =
          change.action === 'edit' && change.scope === 'following' && original
            ? (
                await db.query<Meeting>(
                  meetingSelect +
                    ' WHERE m.series_id=$1 AND m.starts>=$2 ORDER BY m.starts FOR SHARE OF p',
                  [original.seriesId, original.start],
                )
              ).rows
            : original
              ? [original]
              : [];
        const slots: Array<{
          start: string;
          end: string;
          targetMeetingId?: number;
          targetVersion?: number;
          targetOrganizerId?: number;
        }> =
          change.action === 'edit' && change.scope === 'following' && original
            ? targets.map((targetMeeting) => {
                // Shift civil dates while keeping the selected Jerusalem wall time.
                const originalDay = DateTime.fromJSDate(new Date(original.start), {
                  zone,
                }).toISODate()!;
                const shift = DateTime.fromISO(change.date, { zone: 'UTC' }).diff(
                  DateTime.fromISO(originalDay, { zone: 'UTC' }),
                  'days',
                ).days;
                const occurrenceDay = DateTime.fromJSDate(new Date(targetMeeting.start), { zone })
                  .plus({ days: shift })
                  .toISODate()!;
                const occurrence = interval(
                  { ...change, date: occurrenceDay },
                  ownerRole,
                  undefined,
                  targetMeeting.start,
                );
                return {
                  start: occurrence[0],
                  end: occurrence[1],
                  targetMeetingId: targetMeeting.id,
                  targetVersion: targetMeeting.version,
                  targetOrganizerId: targetMeeting.organizerId,
                };
              })
            : times
              ? [{ start: times[0], end: times[1] }]
              : [];
        if (change.action === 'create' && change.recurrence) {
          if (actor.role !== 'boss' && actor.role !== 'admin')
            throw new ForbiddenException('רק מנהל בכיר או מנהל מערכת יכולים ליצור פגישות חוזרות');
          const rule = change.recurrence;
          const firstDay = DateTime.fromISO(change.date, { zone });
          if (rule.endDate && rule.endDate < change.date)
            throw new BadRequestException('תאריך סיום הסדרה קודם לפגישה הראשונה');
          const remainingDays = Math.floor(
            DateTime.fromISO('9999-12-31', { zone }).diff(firstDay, 'days').days,
          );
          if (
            rule.count &&
            rule.count > Math.floor(remainingDays / (rule.frequency === 'weekly' ? 7 : 1)) + 1
          )
            throw new BadRequestException('מספר הפגישות חורג מטווח התאריכים הנתמך');
          const pendingDays = [firstDay];
          while (pendingDays.length) {
            const currentDay = pendingDays.pop()!;
            if (rule.count !== undefined && slots.length >= rule.count) break;
            if (rule.endDate && currentDay.toISODate()! >= rule.endDate) break;
            const nextDay = currentDay.plus({ days: rule.frequency === 'weekly' ? 7 : 1 });
            if (nextDay.year > 9999)
              throw new BadRequestException('סדרת הפגישות חורגת מטווח התאריכים הנתמך');
            if (rule.endDate && nextDay.toISODate()! > rule.endDate) break;
            pendingDays.push(nextDay);
            // Daily series use office working days; Friday and Saturday are closed.
            if (rule.frequency === 'daily' && (nextDay.weekday === 5 || nextDay.weekday === 6))
              continue;
            const occurrence = interval({ ...change, date: nextDay.toISODate()! }, actor.role);
            slots.push({ start: occurrence[0], end: occurrence[1] });
          }
        }
        const targetById = new Map(
          targets.map((targetMeeting) => [targetMeeting.id, targetMeeting]),
        );
        const changedSlots = slots.filter((slot) => {
          const old = slot.targetMeetingId ? targetById.get(slot.targetMeetingId) : original;
          return (
            !old ||
            old.roomId !== change.roomId ||
            new Date(slot.start).getTime() !== new Date(old.start).getTime() ||
            new Date(slot.end).getTime() !== new Date(old.end).getTime()
          );
        });
        const pendingHolds = await db.query<Meeting>(
          `SELECT DISTINCT ON (r.id) -r.id AS id,s.room_id AS "roomId",r.requester_id AS "organizerId",
         p.name || ' ' || p.surname AS organizer,p.role,('בקשה ממתינה: ' || r.title) AS title,
         '' AS description,s.starts AS start,s.ends AS "end",0 AS version
         FROM meeting_requests r JOIN meeting_request_slots s ON s.request_id=r.id
         JOIN people p ON p.id=r.requester_id WHERE r.status='pending' AND r.expires>now() AND s.room_id=$1
         AND EXISTS (SELECT 1 FROM unnest($2::timestamptz[],$3::timestamptz[]) AS proposed(starts,ends)
           WHERE s.starts<proposed.ends AND s.ends>proposed.starts) ORDER BY r.id,s.starts`,
          [
            change.roomId,
            changedSlots.map((slot) => slot.start),
            changedSlots.map((slot) => slot.end),
          ],
        );
        if (pendingHolds.rowCount && actor.role !== 'admin')
          throw new ConflictException(errors.roomHeld);
        const holds = pendingHolds.rows.sort((a, b) => a.id - b.id);
        const overrideHolds = async () => {
          for (const hold of holds) {
            await db.query(
              "UPDATE meeting_requests SET status='invalidated' WHERE id=$1 AND status='pending'",
              [-hold.id],
            );
            await this.notifications.send(
              db,
              hold.organizerId,
              messages.meetingRequestCanceledByAdminBooking,
            );
          }
        };
        // Intervals are half-open: a meeting can start exactly when another ends.
        const overlaps = (
          await db.query<Meeting>(
            meetingSelect +
              ` WHERE m.room_id=$1 AND m.id<>ALL($4::int[]) AND EXISTS
          (SELECT 1 FROM unnest($2::timestamptz[],$3::timestamptz[]) AS proposed(starts,ends)
           WHERE m.starts<proposed.ends AND m.ends>proposed.starts) ORDER BY m.id FOR SHARE OF p`,
            [
              change.roomId,
              slots.map((slot) => slot.start),
              slots.map((slot) => slot.end),
              [...targetById.keys()],
            ],
          )
        ).rows;
        if (
          change.action === 'edit' &&
          change.scope === 'following' &&
          overlaps.some((meeting) => meeting.seriesId === original?.seriesId)
        )
          throw new ConflictException('המועד החדש חופף לפגישה קודמת באותה הסדרה');
        if (overlaps.length && actor.role !== 'boss' && actor.role !== 'admin')
          throw new ConflictException('חדר הישיבות תפוס במועד שנבחר');
        if (change.action === 'create') {
          const invitees = change.invitees.filter((personId) => personId !== actor.id);
          const people = await db.query('SELECT id FROM people WHERE id=ANY($1::int[])', [
            invitees,
          ]);
          if (people.rowCount !== invitees.length)
            throw new BadRequestException(errors.inviteeNotFound);
          const proposal = {
            roomId: change.roomId,
            title: change.title,
            description: change.description,
            private: change.private,
            visit: change.visit,
            invitees,
            recurring: !!change.recurrence,
            slots,
          };
          if (
            actor.role === 'manager' ||
            (actor.role === 'boss' &&
              overlaps.some(
                (m) =>
                  m.organizerId !== actor.id &&
                  (m.role === 'boss' || (m.role === 'manager' && m.ownerSupervisorId !== actor.id)),
              ))
          )
            return makeBookingRequest(db, actor, proposal, overlaps);
          if (
            actor.role === 'boss' &&
            overlaps.some((m) => m.role !== 'manager' && m.organizerId !== actor.id)
          )
            throw new ConflictException(errors.contactAdmin);
          if (overlaps.length || holds.length)
            requireReview(
              actor,
              change,
              [...(await visibleConflicts(db, actor, overlaps)), ...holds],
              token,
            );
          await overrideHolds();
          for (const overlap of overlaps) {
            await notifyInvitees(db, overlap.id, messages.meetingInvitationCanceled, actor.id);
            await db.query('DELETE FROM meetings WHERE id=$1', [overlap.id]);
            if (overlap.organizerId !== actor.id)
              await this.notifications.send(
                db,
                overlap.organizerId,
                messages.meetingCanceledAfterAnotherBooking,
              );
          }
          await invalidateMeetingRequests(
            db,
            overlaps.map((meeting) => meeting.id),
          );
          return insertMeetings(db, actor.id, proposal);
        }
        if (
          change.action === 'edit' &&
          actor.role === 'manager' &&
          original &&
          (change.roomId !== original.roomId ||
            new Date(times![0]).getTime() !== new Date(original.start).getTime() ||
            new Date(times![1]).getTime() !== new Date(original.end).getTime())
        ) {
          const existing = await db.query<{ person_id: number }>(
            'SELECT person_id FROM meeting_invitations WHERE meeting_id=$1',
            [original.id],
          );
          const invitees = (change.invitees ?? existing.rows.map((row) => row.person_id)).filter(
            (personId) => personId !== original!.organizerId,
          );
          const people = await db.query('SELECT id FROM people WHERE id=ANY($1::int[])', [
            invitees,
          ]);
          if (people.rowCount !== invitees.length)
            throw new BadRequestException(errors.inviteeNotFound);
          return makeBookingRequest(
            db,
            actor,
            {
              roomId: change.roomId,
              title: change.title,
              description: change.description,
              private: change.private ?? !!original.private,
              visit: change.visit ?? !!original.visit,
              invitees,
              recurring: false,
              slots,
              targetMeetingId: original.id,
              targetVersion: original.version,
            },
            overlaps,
          );
        }
        if (change.action === 'edit' && change.scope === 'following' && original) {
          const existing = await db.query<{ person_id: number }>(
            'SELECT person_id FROM meeting_invitations WHERE meeting_id=$1',
            [original.id],
          );
          const invitees = (change.invitees ?? existing.rows.map((row) => row.person_id)).filter(
            (personId) => personId !== original!.organizerId,
          );
          const people = await db.query('SELECT id FROM people WHERE id=ANY($1::int[])', [
            invitees,
          ]);
          if (people.rowCount !== invitees.length)
            throw new BadRequestException(errors.inviteeNotFound);
          if (
            actor.role === 'boss' &&
            overlaps.some(
              (meeting) =>
                meeting.organizerId !== actor.id &&
                (meeting.role === 'boss' ||
                  (meeting.role === 'manager' && meeting.ownerSupervisorId !== actor.id)),
            )
          ) {
            // A pending series change must not create a second hold, including on
            // occurrences whose time is unchanged until the approval is complete.
            for (const slot of slots) await assertNoHolds(db, change.roomId, slot.start, slot.end);
            return makeBookingRequest(
              db,
              actor,
              {
                roomId: change.roomId,
                title: change.title,
                description: change.description,
                private: change.private ?? !!original.private,
                visit: change.visit ?? !!original.visit,
                invitees,
                recurring: true,
                slots,
              },
              overlaps,
            );
          }
          if (
            actor.role === 'boss' &&
            overlaps.some(
              (meeting) => meeting.role !== 'manager' && meeting.organizerId !== actor.id,
            )
          )
            throw new ConflictException(errors.contactAdmin);
          const affected = [...targets, ...overlaps].sort((a, b) => a.id - b.id);
          requireReview(
            actor,
            change,
            [...(await visibleConflicts(db, actor, affected)), ...holds],
            token,
          );
          await overrideHolds();
          for (const overlap of overlaps) {
            await notifyInvitees(db, overlap.id, messages.meetingInvitationCanceled, actor.id);
            await db.query('DELETE FROM meetings WHERE id=$1', [overlap.id]);
            if (overlap.organizerId !== actor.id)
              await this.notifications.send(
                db,
                overlap.organizerId,
                messages.meetingCanceledAfterSeriesChange,
              );
          }
          await invalidateMeetingRequests(db, [
            ...targets.map((item) => item.id),
            ...overlaps.map((item) => item.id),
          ]);
          for (const slot of slots) {
            await notifyInvitees(
              db,
              slot.targetMeetingId!,
              messages.recurringMeetingInvitationDetailsUpdated,
              actor.id,
            );
            if (change.invitees) {
              await db.query(
                'DELETE FROM meeting_invitations WHERE meeting_id=$1 AND person_id<>ALL($2::int[])',
                [slot.targetMeetingId, invitees],
              );
              for (const invitee of invitees) {
                const inserted = await db.query(
                  'INSERT INTO meeting_invitations(meeting_id,person_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING person_id',
                  [slot.targetMeetingId, invitee],
                );
                if (inserted.rowCount)
                  await this.notifications.send(
                    db,
                    invitee,
                    messages.invitedToMeeting(change.title),
                    { type: 'invitation', id: slot.targetMeetingId! },
                  );
              }
            }
            await db.query(
              'UPDATE meetings SET title=$2,description=$3,starts=$4,ends=$5,private=COALESCE($6,private),visit=COALESCE($7,visit),room_id=$8,version=version+1 WHERE id=$1',
              [
                slot.targetMeetingId,
                change.title,
                change.description,
                slot.start,
                slot.end,
                change.private ?? null,
                change.visit ?? null,
                change.roomId,
              ],
            );
          }
          if (original.organizerId !== actor.id)
            await this.notifications.send(
              db,
              original.organizerId,
              messages.meetingSeriesUpdatedByAdmin,
            );
          return { id: original.id };
        }
        if (
          change.action === 'edit' &&
          actor.role === 'boss' &&
          original &&
          overlaps.some(
            (meeting) =>
              meeting.organizerId !== actor.id &&
              (meeting.role === 'boss' ||
                (meeting.role === 'manager' && meeting.ownerSupervisorId !== actor.id)),
          )
        ) {
          const existing = await db.query<{ person_id: number }>(
            'SELECT person_id FROM meeting_invitations WHERE meeting_id=$1',
            [original.id],
          );
          const invitees = (change.invitees ?? existing.rows.map((row) => row.person_id)).filter(
            (personId) => personId !== original!.organizerId,
          );
          const people = await db.query('SELECT id FROM people WHERE id=ANY($1::int[])', [
            invitees,
          ]);
          if (people.rowCount !== invitees.length)
            throw new BadRequestException(errors.inviteeNotFound);
          return makeBookingRequest(
            db,
            actor,
            {
              roomId: change.roomId,
              title: change.title,
              description: change.description,
              private: change.private ?? !!original.private,
              visit: change.visit ?? !!original.visit,
              invitees,
              recurring: false,
              slots: [
                {
                  start: times![0],
                  end: times![1],
                  targetMeetingId: original.id,
                  targetVersion: original.version,
                  targetOrganizerId: original.organizerId,
                },
              ],
            },
            overlaps,
          );
        }
        if (
          actor.role === 'boss' &&
          overlaps.some((meeting) => meeting.role !== 'manager' && meeting.organizerId !== actor.id)
        )
          throw new ConflictException('נדרש אישור מבעלי הפגישות החופפות');
        const affected =
          original && original.organizerId !== actor.id ? [original, ...overlaps] : overlaps;
        // Confirmation is tied to this action and the current versions of affected meetings.
        requireReview(
          actor,
          change,
          [...(await visibleConflicts(db, actor, affected)), ...holds],
          token,
        );
        await overrideHolds();

        // Cancellation, notifications and the replacement meeting commit together.
        for (const meeting of overlaps) {
          await notifyInvitees(db, meeting.id, messages.meetingInvitationCanceled, actor.id);
          await db.query('DELETE FROM meetings WHERE id=$1', [meeting.id]);
          if (meeting.organizerId !== actor.id)
            await this.notifications.send(
              db,
              meeting.organizerId,
              messages.meetingCanceledByBooking(meeting.title, actor.name, actor.surname),
            );
        }
        await invalidateMeetingRequests(db, [
          ...overlaps.map((meeting) => meeting.id),
          ...(original ? [original.id] : []),
        ]);
        if (original && original.organizerId !== actor.id) {
          await this.notifications.send(
            db,
            original.organizerId,
            messages.meetingChangedBy(
              original.title,
              change.action === 'cancel',
              actor.name,
              actor.surname,
            ),
          );
        }
        if (change.action === 'cancel') {
          await notifyInvitees(db, change.meetingId, messages.meetingInvitationCanceled, actor.id);
          await db.query('DELETE FROM meetings WHERE id=$1', [change.meetingId]);
          return { ok: true };
        }
        const values = [change.title, change.description, ...times!];
        await notifyInvitees(
          db,
          change.meetingId,
          messages.meetingInvitationDetailsUpdated,
          actor.id,
        );
        if (change.invitees) {
          const invitees = change.invitees.filter((personId) => personId !== original!.organizerId);
          const people = await db.query('SELECT id FROM people WHERE id=ANY($1::int[])', [
            invitees,
          ]);
          if (people.rowCount !== invitees.length)
            throw new BadRequestException(errors.inviteeNotFound);
          await db.query(
            'DELETE FROM meeting_invitations WHERE meeting_id=$1 AND person_id<>ALL($2::int[])',
            [change.meetingId, invitees],
          );
          for (const invitee of invitees) {
            const inserted = await db.query(
              'INSERT INTO meeting_invitations(meeting_id,person_id) VALUES ($1,$2) ON CONFLICT DO NOTHING RETURNING person_id',
              [change.meetingId, invitee],
            );
            if (inserted.rowCount)
              await this.notifications.send(db, invitee, messages.invitedToMeeting(change.title), {
                type: 'invitation',
                id: change.meetingId,
              });
          }
        }
        const result = await db.query(
          'UPDATE meetings SET title=$1,description=$2,starts=$3,ends=$4,private=COALESCE($6,private),visit=COALESCE($7,visit),room_id=$8,version=version+1 WHERE id=$5 RETURNING id',
          [
            ...values,
            change.meetingId,
            change.private ?? null,
            change.visit ?? null,
            change.roomId,
          ],
        );
        return result.rows[0];
      });
    });
  }
}
