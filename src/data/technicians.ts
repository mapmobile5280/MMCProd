/**
 * Public "Meet the Techs" profiles.
 *
 * No real technician details are published yet, so this list is empty and the
 * page shows neutral "coming soon" cards.
 *
 * To add a real tech:
 * 1. Put a transparent cutout photo in /public/team/ (PNG or WebP).
 * 2. Add a profile below. Photos show on a white background by day and a black
 *    background at night, so the image must have no background of its own.
 */
export type TechnicianProfile = {
  slug: string;
  name: string;
  firstName: string;
  role: string;
  photo: string;
  photoAlt: string;
  location: string;
  experience: string;
  specialties: string[];
  teaser: string;
  bio: string[];
  training: string[];
  favoritePart: string;
  offClock: string;
  goToSetup: string;
};

export const TECHNICIANS: TechnicianProfile[] = [];
