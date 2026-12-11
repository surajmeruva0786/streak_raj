import { icon } from './icons.js';
import { profiles, selectedProfile } from './profiles.js';

const profile = selectedProfile(location.search);
if (profile) {
  document.title = 'StreakRaj · ' + profile.name;
  import('./app.js');
} else {
  const requestedPage = /^#[a-z]+$/.test(location.hash) ? location.hash : '';
  document.querySelector('#app').classList.add('profile-home');
  document.querySelector('#app').innerHTML = '<main class="profile-chooser">'
    + '<div class="profile-chooser-brand"><span class="brand-mark">' + icon('logo', 20) + '</span><span>streakraj.</span></div>'
    + '<h1>Who’s tracking?</h1><nav class="profile-choices" aria-label="Choose a profile">'
    + Object.values(profiles).map(({ id, name, initial, color }) =>
      '<a class="profile-choice" href="?profile=' + id + requestedPage + '">'
      + '<span class="profile-picture ' + color + '" aria-hidden="true">' + initial + '</span>'
      + '<strong>' + name + '</strong></a>').join('')
    + '</nav></main>';
}
