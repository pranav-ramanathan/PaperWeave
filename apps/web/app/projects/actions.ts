'use server';

import {
  acceptInvitation,
  AppError,
  approveDataset,
  cancelInvitation,
  createFromTemplate,
  createProject,
  deleteFile,
  deleteProject,
  fileUses,
  getProject,
  invite,
  lookUpDoi,
  proposeFileRename,
  recordEvidence,
  removeChart,
  removeEvidence,
  removeMember,
  renameFileAndReferences,
  renameLabel,
  renameProject,
  requestBuild,
  restoreRevision,
  revisionOfNow,
  saveChart,
  saveRevision,
  changeLanguageSettings,
  languageChange,
  setLanguageSettings,
  setModelProcessing,
  setRole,
  setCompiler,
  setRootFile,
  transferOwnership,
  withdrawInvitation,
} from '@paperweave/server';
import { comparison, NOW } from '../../lib/compare';
import { redirect } from 'next/navigation';
import { act, attempt, baseUrl, blobs, db, requireUser, sendEmail } from '../../lib/server';

// A browser sends a line break in a form as two characters and counts it as one in the field.
const text = (form: FormData, name: string) => String(form.get(name) ?? '').replace(/\r\n/g, '\n');

/**
 * The paper's full page. /projects/[id] opens the editor now, so the flows that report back with
 * `?…` and `#…` (an error, "saved", #revisions, #bibliography) land here instead.
 */
const overview = (projectId: string) => `/projects/${projectId}/overview`;

export async function createAction(form: FormData) {
  const user = await requireUser('/projects');
  await act('/projects', async () => {
    // A paper starts from the ready-to-compile article unless the form says otherwise: an
    // empty `template` ("Empty paper") is a paper with no files.
    const template = form.get('template') === null ? 'article' : text(form, 'template');
    const made = template
      ? await createFromTemplate(db(), blobs(), user.id, text(form, 'name'), template)
      : await createProject(db(), user.id, text(form, 'name'));
    return `/projects/${made.id}`;
  });
}

/** Invite someone by email. Unsent, the invitation is taken back: the link is nowhere else. */
async function inviteByEmail(
  user: { id: string; email: string; name?: string | null },
  projectId: string,
  address: string,
  asRole: string,
) {
  const { token, email, role } = await invite(db(), user.id, projectId, address, asRole);
  const paper = (await getProject(db(), user.id, projectId)).name;
  const by = user.name ? `${user.name} (${user.email})` : user.email;
  await sendEmail(
    email,
    'You have been invited to a paper on PaperWeave',
    `${by} invited you to work on the paper "${paper}" as ${role === 'editor' ? 'an' : 'a'} ${role}.\n\nOpen this link to join:\n\n${baseUrl()}/invitations/${token}\n\nThe link works once, for this email address, for 14 days.`,
  ).catch(async (err) => {
    // The person is told on the page rather than shown an error.
    console.error('invitation email failed:', (err as Error).name);
    await withdrawInvitation(db(), token);
    throw new AppError('unavailable', 'The invitation could not be emailed. Try again later.');
  });
  return email;
}

export async function inviteAction(projectId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    const email = await inviteByEmail(user, projectId, text(form, 'email'), text(form, 'role'));
    return `${back}?invited=${encodeURIComponent(email)}`;
  });
}

export async function cancelInvitationAction(
  projectId: string,
  invitationId: string,
  email: string,
) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await cancelInvitation(db(), user.id, projectId, invitationId);
    return `${back}?cancelled=${encodeURIComponent(email)}`;
  });
}

export async function roleAction(projectId: string, memberId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await setRole(db(), user.id, projectId, memberId, text(form, 'role'));
    return `${back}?saved=1`;
  });
}

export async function removeAction(projectId: string, memberId: string) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    const { email, name } = await removeMember(db(), user.id, projectId, memberId);
    // Someone who just left has nothing more to see here, but is told they left.
    return memberId === user.id
      ? `/projects?left=${encodeURIComponent(name)}`
      : `${back}?removed=${encodeURIComponent(email)}`;
  });
}

// The Share dialog's own. It stays open over the editor, so each answers with what was refused,
// if anything, for the dialog to say: a form's action above goes to a page instead, and its
// redirect would reach the dialog as an error named NEXT_REDIRECT.

export async function shareInviteAction(projectId: string, email: string, role: string) {
  const user = await requireUser(`/projects/${projectId}`);
  return attempt(() => inviteByEmail(user, projectId, email, role));
}

export async function shareCancelAction(projectId: string, invitationId: string) {
  const user = await requireUser(`/projects/${projectId}`);
  return attempt(() => cancelInvitation(db(), user.id, projectId, invitationId));
}

export async function shareRoleAction(projectId: string, memberId: string, role: string) {
  const user = await requireUser(`/projects/${projectId}`);
  return attempt(() => setRole(db(), user.id, projectId, memberId, role));
}

export async function shareRemoveAction(projectId: string, memberId: string) {
  const user = await requireUser(`/projects/${projectId}`);
  let left: string | undefined;
  const refused = await attempt(async () => {
    const { name } = await removeMember(db(), user.id, projectId, memberId);
    if (memberId === user.id) left = name;
  });
  // Someone who just left has nothing more to see here, but is told they left.
  if (left !== undefined) redirect(`/projects?left=${encodeURIComponent(left)}`);
  return refused;
}

export async function joinAction(token: string) {
  const back = `/invitations/${token}`;
  const user = await requireUser(back);
  await act(back, async () => `/projects/${(await acceptInvitation(db(), user.id, token)).id}`);
}

export async function saveRevisionAction(projectId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    const { number } = await saveRevision(db(), blobs(), user.id, projectId, text(form, 'name'));
    return `${back}?revision=${number}#revisions`;
  });
}

/**
 * Show what changed from one revision to another, or to the paper as it is now: a revision is
 * made of that first, unless the latest one is it already.
 */
export async function compareAction(projectId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    const [from, to] = [text(form, 'from'), text(form, 'to')];
    const end = to === NOW ? (await revisionOfNow(db(), blobs(), user.id, projectId)).id : to;
    return comparison(projectId, from, end);
  });
}

export async function buildRevisionAction(projectId: string, revisionId: string) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await requestBuild(db(), user.id, projectId, { revisionId });
    return `${back}?building=1#revisions`;
  });
}

export async function buildNowAction(projectId: string) {
  const back = `/projects/${projectId}/submit`;
  const user = await requireUser(back);
  await act(back, async () => {
    await requestBuild(db(), user.id, projectId);
  });
}

export async function restoreAction(projectId: string, revisionId: string) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    const { number } = await restoreRevision(db(), blobs(), user.id, projectId, revisionId);
    return `${back}?restored=${number}#revisions`;
  });
}

export async function renameAction(projectId: string, fileId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    const path = text(form, 'path');
    // Always look first: a file can be named in ways this app does not read.
    await proposeFileRename(db(), blobs(), user.id, projectId, fileId, path);
    return `/projects/${projectId}/files/${fileId}/rename?to=${encodeURIComponent(path)}`;
  });
}

/** Carry out a file rename from the page that showed its changes. */
export async function renameFileAction(projectId: string, fileId: string, form: FormData) {
  const to = text(form, 'to');
  const back = `/projects/${projectId}/files/${fileId}/rename?to=${encodeURIComponent(to)}`;
  const user = await requireUser(back);
  await act(back, async () => {
    // "Rename only" sends no digest: the lines that name the file are left as they are.
    const digest = form.get('how') === 'only' ? undefined : text(form, 'digest');
    const { places } = await renameFileAndReferences(
      db(),
      blobs(),
      user.id,
      projectId,
      fileId,
      to,
      digest,
    );
    return `${overview(projectId)}?moved=${encodeURIComponent(to)}&places=${places}`;
  });
}

export async function deleteFileAction(projectId: string, fileId: string, form: FormData) {
  const paper = `/projects/${projectId}`;
  const sure = form.get('sure') === '1';
  // A refusal on the confirming page comes back to it, not to the paper.
  const back = sure ? `${paper}/files/${fileId}/delete` : overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    // Look first: a file the paper reads is deleted only from the page that shows the lines.
    if (!sure) {
      const { lines } = await fileUses(db(), blobs(), user.id, projectId, fileId);
      if (lines.length > 0) return `${paper}/files/${fileId}/delete`;
    }
    const gone = await deleteFile(db(), blobs(), user.id, projectId, fileId);
    return `${overview(projectId)}?deleted=${encodeURIComponent(gone.path)}&in=${gone.revision}`;
  });
}

export async function rootAction(projectId: string, fileId: string) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await setRootFile(db(), user.id, projectId, fileId);
    return `${back}?root=1`;
  });
}

export async function compilerAction(projectId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await setCompiler(db(), user.id, projectId, text(form, 'compiler'));
    return `${back}?compiler=1`;
  });
}

export async function renamePaperAction(projectId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await renameProject(db(), user.id, projectId, text(form, 'name'));
    return `${back}?renamed=1`;
  });
}

/** Delete the paper for everyone. Only from the page that says what goes with it. */
export async function deletePaperAction(projectId: string, form: FormData) {
  const back = `/projects/${projectId}/delete`;
  const user = await requireUser(back);
  await act(back, async () => {
    const { name } = await deleteProject(db(), user.id, projectId, text(form, 'name'));
    return `/projects?deleted=${encodeURIComponent(name)}`;
  });
}

/** Hand the paper to another member. Only from the page that says what that means. */
export async function transferOwnerAction(projectId: string, form: FormData) {
  const back = `/projects/${projectId}/owner`;
  const user = await requireUser(back);
  await act(back, async () => {
    const { email } = await transferOwnership(db(), user.id, projectId, text(form, 'member'));
    return `${overview(projectId)}?owner=${encodeURIComponent(email)}`;
  });
}

export async function renameLabelAction(projectId: string, form: FormData) {
  const [from, to] = [text(form, 'from'), text(form, 'to')];
  // A refusal goes back to the list of changes, made afresh, with the reason above it.
  const back = `/projects/${projectId}/labels/rename?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const user = await requireUser(back);
  await act(back, async () => {
    const digest = text(form, 'digest');
    const { places } = await renameLabel(db(), blobs(), user.id, projectId, from, to, digest);
    return `${overview(projectId)}?relabelled=${encodeURIComponent(to)}&places=${places}#labels`;
  });
}

export async function lookUpDoiAction(projectId: string, key: string) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await lookUpDoi(db(), blobs(), user.id, projectId, key);
    return `${back}?looked=${encodeURIComponent(key)}#bibliography`;
  });
}

export async function recordEvidenceAction(projectId: string, key: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await recordEvidence(db(), blobs(), user.id, projectId, key, {
      claim: text(form, 'claim'),
      verdict: text(form, 'verdict'),
      note: text(form, 'note'),
    });
    return `${back}?checked=${encodeURIComponent(key)}#bibliography`;
  });
}

export async function removeEvidenceAction(projectId: string, checkId: string) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    const { key } = await removeEvidence(db(), user.id, projectId, checkId);
    // The same words twice would not take the keyboard again, so each removal has its own n.
    return `${back}?unchecked=${encodeURIComponent(key)}&n=${Date.now().toString(36)}#bibliography`;
  });
}

export async function approveDatasetAction(projectId: string, fileId: string, form: FormData) {
  const back = `/projects/${projectId}/data/${fileId}`;
  const user = await requireUser(back);
  await act(back, async () => {
    const all = (name: string) => form.getAll(name).map(String);
    const [names, types, units] = [all('name'), all('type'), all('unit')];
    const others = text(form, 'otherMissing')
      .split(',')
      .map((m) => m.trim())
      .filter(Boolean);
    await approveDataset(db(), blobs(), user.id, projectId, fileId, {
      version: text(form, 'version'),
      columns: names.map((name, i) => ({ name, type: types[i], unit: units[i] ?? '' })),
      missing: [...all('missing'), ...others],
      attribution: text(form, 'attribution'),
      exported: form.get('exported') === 'on',
    });
    return `${overview(projectId)}?described=${encodeURIComponent(fileId)}#data`;
  });
}

export async function saveChartAction(
  projectId: string,
  chartId: string | null,
  dataset: string,
  form: FormData,
) {
  const back = chartId
    ? `/projects/${projectId}/charts/${chartId}`
    : `/projects/${projectId}/charts/new?data=${encodeURIComponent(dataset)}`;
  const user = await requireUser(back);
  await act(back, async () => {
    const fields = Object.fromEntries(
      ['name', 'kind', 'x', 'y', 'series', 'combine', 'gaps', 'title', 'caption', 'alt'].map(
        (n) => [n, text(form, n)],
      ),
    );
    const id = await saveChart(db(), blobs(), user.id, projectId, {
      ...fields,
      dataset,
      ...(chartId ? { id: chartId } : {}),
    });
    return `/projects/${projectId}/charts/${id}`;
  });
}

export async function removeChartAction(projectId: string, chartId: string) {
  const back = `/projects/${projectId}/charts/${chartId}`;
  const user = await requireUser(back);
  await act(back, async () => {
    const { name } = await removeChart(db(), user.id, projectId, chartId);
    return `${overview(projectId)}?chartRemoved=${encodeURIComponent(name)}#data`;
  });
}

export async function languageAction(projectId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    // One word to a line, or several with spaces between.
    const words = (v: string) => v.split(/\s+/).filter(Boolean);
    const sent = {
      language: text(form, 'language'),
      glossary: words(text(form, 'glossary')),
      // The rules still ticked stay off.
      off: form.getAll('off').map(String),
    };
    const shownGlossary = form.get('shownGlossary');
    if (shownGlossary === null) {
      // A form drawn before the page said what it showed: save it whole, as it always was.
      await setLanguageSettings(db(), user.id, projectId, sent);
    } else {
      // Only what the person changed on the page is applied to what the paper holds now.
      const shown = {
        language: text(form, 'shownLanguage'),
        glossary: words(String(shownGlossary)),
        off: form.getAll('shownOff').map(String),
      };
      await changeLanguageSettings(db(), user.id, projectId, languageChange(shown, sent));
    }
    return `${back}?language=1#language`;
  });
}

export async function modelProcessingAction(projectId: string, form: FormData) {
  const back = overview(projectId);
  const user = await requireUser(back);
  await act(back, async () => {
    await setModelProcessing(db(), user.id, projectId, form.get('allow') === 'on');
    return `${back}?assistance=1#assistance`;
  });
}
