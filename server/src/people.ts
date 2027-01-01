import type { Db } from './db.ts';

export type Relation = 'self' | 'managed' | 'shared' | 'member';
export type Person = {
  id: string;
  name: string;
  relationship: string | null;
  relation: Relation;
  /** "You", "Your son, 6", "Your mother" */
  label: string;
  age: number | null;
  isMinor: boolean;
  /** May open this person's record. */
  canOpen: boolean;
  householdId: string;
  scopes: string[];
};

/** Everyone the acting user may see, as row-level security allows. */
export async function listPeople(db: Db, userId: string): Promise<Person[]> {
  const { rows } = await db.query(
    `SELECT p.id, p.display_name, p.relationship, p.is_minor, p.household_id,
            p.user_id = $1 AS is_self, p.managed_by_user_id = $1 AS is_managed,
            g.scopes, b.date_of_birth
     FROM usra.persons p
     LEFT JOIN usra.access_grants g ON g.person_id = p.id AND g.grantee_user_id = $1 AND g.revoked_at IS NULL
                                    AND (g.expires_at IS NULL OR g.expires_at > now())
     LEFT JOIN usra.person_basics() b ON b.person_id = p.id
     WHERE p.archived_at IS NULL
     ORDER BY coalesce(p.user_id = $1, false) DESC, coalesce(p.managed_by_user_id = $1, false) DESC, p.created_at`,
    [userId],
  );
  return rows.map((r) => {
    const relation: Relation = r.is_self ? 'self' : r.is_managed ? 'managed' : r.scopes ? 'shared' : 'member';
    const age = r.date_of_birth ? ageOn(new Date(r.date_of_birth), new Date()) : null;
    const ageText = age === 0 ? monthsOld(new Date(r.date_of_birth), new Date()) : age;   // "11 months", not "0"
    const scopes: string[] = relation === 'self' || relation === 'managed' ? ['all'] : (r.scopes ?? []);
    const rel = r.relationship && r.relationship !== 'self' ? r.relationship : null;
    const label = relation === 'self' ? 'You' : rel ? `Your ${rel}${r.is_minor && ageText !== null ? `, ${ageText}` : ''}` : 'In your family';
    return {
      id: r.id, name: r.display_name, relationship: rel, relation, label, age, isMinor: r.is_minor,
      canOpen: relation !== 'member' && (scopes.includes('all') || scopes.includes('view_passport')),
      householdId: r.household_id, scopes,
    };
  });
}

export function ageOn(birth: Date, day: Date) {
  let age = day.getFullYear() - birth.getFullYear();
  const m = day.getMonth() - birth.getMonth();
  if (m < 0 || (m === 0 && day.getDate() < birth.getDate())) age--;
  return age;
}

/** For a baby under one: "11 months". */
export function monthsOld(birth: Date, day: Date) {
  const months = (day.getFullYear() - birth.getFullYear()) * 12 + day.getMonth() - birth.getMonth() - (day.getDate() < birth.getDate() ? 1 : 0);
  return months < 1 ? 'under 1 month' : `${months} ${months === 1 ? 'month' : 'months'}`;
}

export const can = (person: Person | undefined, scope: string) =>
  !!person && (person.scopes.includes('all') || person.scopes.includes(scope));
