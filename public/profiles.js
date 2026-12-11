export const profiles = {
  raj: { id: 'raj', name: 'RAJ', initial: 'R', color: 'violet' },
  raji: { id: 'raji', name: 'RAJI', initial: 'R', color: 'teal' },
};

export function selectedProfile(search) {
  const id = new URLSearchParams(search).get('profile');
  return Object.hasOwn(profiles, id) ? profiles[id] : undefined;
}

export function profileCollections(workspace, profileId) {
  const workspacePath = ['users', workspace];
  return profileId === 'raji' ? [...workspacePath, 'profiles', 'raji'] : workspacePath;
}
