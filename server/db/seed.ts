import type Database from 'better-sqlite3';

function minutesAgo(mins: number): string {
  return new Date(Date.now() - mins * 60_000).toISOString();
}

function minutesFromNow(mins: number): string {
  return new Date(Date.now() + mins * 60_000).toISOString();
}

export function seedDatabaseIfEmpty(db: Database.Database): void {
  const roomCount = (
    db.prepare('SELECT COUNT(*) as count FROM rooms').get() as { count: number }
  ).count;

  if (roomCount > 0) {
    return;
  }

  const insertRoom = db.prepare(
    `INSERT INTO rooms (room_number, floor, room_type, guest_name, check_in, check_out, vip_status)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );

  const rooms: Array<[string, number, string, string, string, string, number]> = [
    ['101', 1, 'Standard', 'Marcus Vance', '2026-11-21', '2026-11-25', 0],
    ['204', 2, 'Deluxe', 'Amira Al-Mansoor', '2026-11-22', '2026-11-26', 1],
    ['308', 3, 'Deluxe', 'Henrik Lindqvist', '2026-11-20', '2026-11-24', 0],
    ['412', 4, 'Suite', 'Claire Beaumont', '2026-11-21', '2026-11-27', 1],
    ['504', 5, 'Suite', 'Elena Rostova', '2026-11-22', '2026-11-26', 1],
    ['510', 5, 'Penthouse', 'Julian Sterling', '2026-11-20', '2026-11-28', 1],
  ];

  const insertStaff = db.prepare(
    `INSERT INTO staff_members (name, role, department, is_on_duty)
     VALUES (?, ?, ?, ?)`
  );

  const staff: Array<[string, string, string, number]> = [
    ['Nadia Karim', 'Floor Supervisor', 'Housekeeping', 1],
    ['Sofia Morales', 'Senior Room Attendant', 'Housekeeping', 1],
    ['David Chen', 'Chief HVAC Engineer', 'Maintenance', 1],
    ['Tomasz Kowalski', 'Facilities Technician', 'Maintenance', 1],
    ['Jean-Luc Moreau', 'In-Room Dining Captain', 'Room Service', 1],
    ['Priya Nair', 'Chef de Rang', 'Room Service', 1],
    ['Antoine Laurent', 'Les Clefs d’Or Concierge', 'Concierge', 1],
    ['Layla Hassan', 'Guest Relations Specialist', 'Front Desk', 1],
    ['Victor Okafor', 'Duty Security Officer', 'Security', 1],
    ['Camille Deschamps', 'Duty Manager', 'Front Desk', 1],
  ];

  const insertTicket = db.prepare(
    `INSERT INTO tickets (
      room_number, guest_name, raw_message, ai_summary,
      department, priority, sentiment, status, assigned_staff,
      is_escalated, escalation_reason, sla_deadline,
      created_at, updated_at, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  );

  const insertChat = db.prepare(
    `INSERT INTO chat_messages (room_number, sender, content, linked_ticket_id, timestamp)
     VALUES (?, ?, ?, ?, ?)`
  );

  const insertAudit = db.prepare(
    `INSERT INTO audit_logs (ticket_id, action, actor, details, timestamp)
     VALUES (?, ?, ?, ?, ?)`
  );

  const transaction = db.transaction(() => {
    for (const r of rooms) {
      insertRoom.run(...r);
    }
    for (const s of staff) {
      insertStaff.run(...s);
    }

    // Seed realistic luxury hotel operational tickets spanning every department & lifecycle stage
    const t1 = Number(
      insertTicket.run(
        '510',
        'Julian Sterling',
        'There is water slowly dripping from the ceiling vent in the master bathroom. We need someone immediately.',
        'Active ceiling water leak in Penthouse 510 master bathroom — immediate plumbing containment required',
        'Maintenance',
        'Urgent',
        'Angry',
        'In Progress',
        'David Chen',
        1,
        'Urgent safety/water damage report from VIP Penthouse guest with Angry sentiment',
        minutesFromNow(4),
        minutesAgo(6),
        minutesAgo(3),
        null
      ).lastInsertRowid
    );

    const t2 = Number(
      insertTicket.run(
        '504',
        'Elena Rostova',
        'Could we please have two extra down pillows and fresh bath towels delivered to Suite 504 before dinner?',
        'Deliver two extra down pillows and fresh bath towel set to Suite 504',
        'Housekeeping',
        'Medium',
        'Positive',
        'Resolved',
        'Nadia Karim',
        0,
        null,
        minutesAgo(5),
        minutesAgo(28),
        minutesAgo(11),
        minutesAgo(11)
      ).lastInsertRowid
    );

    const t3 = Number(
      insertTicket.run(
        '412',
        'Claire Beaumont',
        'I ordered sparkling water and the lobster bisque 35 minutes ago and it still has not arrived. I have a call soon.',
        'Delayed in-room dining order (sparkling water & lobster bisque) for VIP Suite 412 — expedite immediately',
        'Room Service',
        'High',
        'Frustrated',
        'Assigned',
        'Jean-Luc Moreau',
        1,
        'Frustrated VIP guest reporting overdue in-room dining delivery',
        minutesAgo(2),
        minutesAgo(24),
        minutesAgo(8),
        null
      ).lastInsertRowid
    );

    const t4 = Number(
      insertTicket.run(
        '204',
        'Amira Al-Mansoor',
        'Please arrange a private Mercedes S-Class airport transfer for tomorrow morning at 08:30 to Terminal 2.',
        'Book private Mercedes S-Class chauffeur to Terminal 2 at 08:30 tomorrow for Room 204',
        'Concierge',
        'Medium',
        'Positive',
        'Assigned',
        'Antoine Laurent',
        0,
        null,
        minutesFromNow(22),
        minutesAgo(13),
        minutesAgo(9),
        null
      ).lastInsertRowid
    );

    const t5 = Number(
      insertTicket.run(
        '308',
        'Henrik Lindqvist',
        'The safe in my closet is flashing an error code and will not lock my passport inside.',
        'In-room safe keypad error in Room 308 — requires security reset and verification',
        'Security',
        'High',
        'Neutral',
        'Pending',
        null,
        0,
        null,
        minutesFromNow(14),
        minutesAgo(6),
        minutesAgo(6),
        null
      ).lastInsertRowid
    );

    const t6 = Number(
      insertTicket.run(
        '101',
        'Marcus Vance',
        'Could I request a late check-out at 2:00 PM on Wednesday and have a copy of my folio emailed?',
        'Late check-out request (14:00) and itemized invoice folio delivery for Room 101',
        'Front Desk',
        'Low',
        'Neutral',
        'Verified',
        'Layla Hassan',
        0,
        null,
        minutesAgo(20),
        minutesAgo(72),
        minutesAgo(54),
        minutesAgo(58)
      ).lastInsertRowid
    );

    const t7 = Number(
      insertTicket.run(
        '204',
        'Amira Al-Mansoor',
        'Fresh orchid floral arrangement and chilled mint tea for two in Room 204.',
        'Afternoon herbal tea service and fresh floral refresh for Deluxe Room 204',
        'Room Service',
        'Low',
        'Positive',
        'Verified',
        'Priya Nair',
        0,
        null,
        minutesAgo(45),
        minutesAgo(95),
        minutesAgo(82),
        minutesAgo(84)
      ).lastInsertRowid
    );

    // Seed initial welcome & recent conversation for Suite 504
    insertChat.run(
      '504',
      'ai',
      'Good morning, Ms. Rostova. Welcome to Lumière Hotel & Suites. I am your personal suite concierge for Suite 504 — whether you would like dining hours, in-room service, housekeeping, or private local arrangements, simply write to me at any time.',
      null,
      minutesAgo(45)
    );
    insertChat.run(
      '504',
      'guest',
      'Could we please have two extra down pillows and fresh bath towels delivered to Suite 504 before dinner?',
      t2,
      minutesAgo(28)
    );
    insertChat.run(
      '504',
      'ai',
      'Certainly, Ms. Rostova. I have dispatched your request for two Hungarian goose-down pillows and a fresh set of Egyptian cotton bath towels to our Housekeeping team (Ticket #' +
        t2 +
        '). Nadia Karim will ensure everything is placed in Suite 504 shortly.',
      t2,
      minutesAgo(27)
    );
    insertChat.run(
      '504',
      'staff',
      'Housekeeping update (Nadia Karim): Your extra down pillows and fresh bath towels have been delivered and arranged in Suite 504. Please tap "Confirm & Verify Resolution" in your request tracker if everything meets your expectations.',
      t2,
      minutesAgo(11)
    );

    // Seed brief chat context for Penthouse 510 & Suite 412
    insertChat.run(
      '510',
      'guest',
      'There is water slowly dripping from the ceiling vent in the master bathroom. We need someone immediately.',
      t1,
      minutesAgo(6)
    );
    insertChat.run(
      '510',
      'ai',
      'Mr. Sterling, please accept our sincerest apologies. I have immediately alerted Chief Engineer David Chen and escalated this directly to our Duty Manager (Ticket #' +
        t1 +
        '). Engineering is en route to Penthouse 510 right now and will arrive within minutes.',
      t1,
      minutesAgo(6)
    );
    insertChat.run(
      '412',
      'guest',
      'I ordered sparkling water and the lobster bisque 35 minutes ago and it still has not arrived. I have a call soon.',
      t3,
      minutesAgo(24)
    );
    insertChat.run(
      '412',
      'ai',
      'Ms. Beaumont, I sincerely apologize for the delay with your in-room dining order. I have flagged Ticket #' +
        t3 +
        ' as High Priority and alerted In-Room Dining Captain Jean-Luc Moreau and our Duty Manager to expedite your lobster bisque and sparkling water immediately.',
      t3,
      minutesAgo(24)
    );

    // Seed audit log trail
    insertAudit.run(
      t7,
      'Ticket Verified',
      'Amira Al-Mansoor (Guest)',
      'Guest confirmed Room Service delivery in Room 204 met expectations (resolved in 11m).',
      minutesAgo(82)
    );
    insertAudit.run(
      t6,
      'Ticket Verified',
      'Marcus Vance (Guest)',
      'Guest verified late check-out confirmation and folio email for Room 101 (resolved in 14m).',
      minutesAgo(54)
    );
    insertAudit.run(
      t2,
      'Status → Resolved',
      'Nadia Karim (Housekeeping)',
      'Delivered two down pillows and fresh towel set to Suite 504. Awaiting guest verification.',
      minutesAgo(11)
    );
    insertAudit.run(
      t4,
      'Assigned to Staff',
      'Antoine Laurent (Concierge)',
      'Confirmed Mercedes S-Class chauffeur dispatch for Room 204 tomorrow at 08:30.',
      minutesAgo(9)
    );
    insertAudit.run(
      t3,
      'Auto-Escalated',
      'Lumière Escalation Engine',
      'Escalated Ticket #' +
        t3 +
        ' (Suite 412, Room Service): Frustrated VIP guest with overdue meal order.',
      minutesAgo(8)
    );
    insertAudit.run(
      t5,
      'Ticket Created',
      'Lumière Triage Agent',
      'Routed Room 308 safe lock error to Security queue (Priority: High, SLA: 20m).',
      minutesAgo(6)
    );
    insertAudit.run(
      t1,
      'Auto-Escalated',
      'Lumière Escalation Engine',
      'Urgent escalation for Penthouse 510 (Maintenance): Active bathroom ceiling leak; Chief Engineer David Chen dispatched.',
      minutesAgo(3)
    );
  });

  transaction();
}
