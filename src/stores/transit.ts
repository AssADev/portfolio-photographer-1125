import { atom } from 'nanostores';

/**
 * A page change that carries something over, from what the page left shows to what the next one does :
 * - `flight` : a print of the home grows into the first picture of its project ;
 * - `continue` : scrolled past the end of a project, into the next one (the same pixels before and after) ;
 * - `home` : from a project back to the home : its page fades into its paper, the garden opens on it (its first print
 *   falls, the lawn bursts out from under it) ;
 * - `lawn` : from the page that does not exist to the home : the same lawn, its first print already fallen, carries on ;
 * - `meadow` : from the garden to the page that does not exist : the lawn draws in to its round ;
 * - `stroll` : from one path through the garden to another (the home, the links' page) : the lawn stays, the prints of the
 *   one go, those of the other fall ;
 * - `pond` : from the home to the pond's page : the lawn withdraws from the middle as the pond opens there ;
 * - `shore` : from the pond's page to the home, or to a project : the pond withdraws from the middle as the lawn spreads
 *   there (under the photo opened, flying to the middle of the screen).
 * Without it, what lies on the page goes off, then the next one comes its own way. Cleared by the page that arrives.
 */
export const $seamless = atom<null | 'flight' | 'continue' | 'home' | 'lawn' | 'meadow' | 'pond' | 'shore' | 'stroll'>(
	null
);
