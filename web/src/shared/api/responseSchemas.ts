import { z } from 'zod';
import { offerDayStatuses, roles, sites, stationOs } from '@shared/model';
import type { Meeting, Review, Workspace } from '@shared/model';

const personSchema = z.object({
  id: z.number(),
  name: z.string(),
  surname: z.string(),
  upn: z.string(),
  role: z.enum(roles),
  site: z.enum(sites).nullable(),
  supervisorId: z.number().nullable(),
});

export const meetingSchema = z.object({
  id: z.number(),
  roomId: z.number(),
  organizerId: z.number(),
  organizer: z.string(),
  role: z.enum(roles),
  title: z.string(),
  description: z.string(),
  start: z.string(),
  end: z.string(),
  version: z.number(),
  private: z.boolean().optional(),
  visit: z.boolean().optional(),
  seriesId: z.number().nullable().optional(),
  pending: z.boolean().optional(),
  ownerSupervisorId: z.number().nullable().optional(),
}) satisfies z.ZodType<Meeting>;

const stationSchema = z.object({
  id: z.number(),
  ownerId: z.number(),
  owner: z.string(),
  site: z.enum(sites),
  room: z.string(),
  os: z.enum(stationOs),
  description: z.string(),
});

export const workspaceSchema = z.object({
  me: personSchema,
  rooms: z.array(z.object({ id: z.number(), name: z.string(), site: z.enum(sites) })),
  stations: z.array(stationSchema),
  offers: z.array(
    z.object({
      id: z.number(),
      station: stationSchema,
      note: z.string(),
      days: z.array(z.object({ date: z.string(), status: z.enum(offerDayStatuses) })),
    }),
  ),
  meetings: z.array(meetingSchema),
  notices: z.array(
    z.object({
      id: z.number(),
      message: z.string(),
      created: z.string(),
      seen: z.boolean(),
      targetType: z.enum(['request', 'exchange', 'invitation', 'offer']).nullable(),
      targetId: z.number().nullable(),
    }),
  ),
}) satisfies z.ZodType<Workspace>;

export const reviewSchema = z.object({
  message: z.string(),
  affected: z.array(meetingSchema),
  token: z.string(),
  waitSeconds: z.number(),
}) satisfies z.ZodType<Review>;

export const apiErrorSchema = z.object({ message: z.string().optional() });
