import { signOut } from 'firebase/auth'
import { httpsCallable } from 'firebase/functions'
import { auth, functions, ACT_AS_FLAG } from '@/lib/firebase'

const actAsUserFn = httpsCallable<{ personId: string }, { token: string; name: string | null }>(functions, 'actAsUser')

// Opens a new tab showing the app as this person sees it. The tab is opened
// before the function call so the browser counts it as a response to the
// click and doesn't block it as a popup. The token travels in the URL hash,
// which never reaches a server, and ActAsPage wipes it from the address bar
// and history as soon as it reads it.
export async function startActAs(personId: string) {
  const tab = window.open('', '_blank')
  if (!tab) throw new Error('Your browser blocked the new tab. Allow pop-ups for this site and try again.')
  try {
    const { data } = await actAsUserFn({ personId })
    tab.opener = null
    tab.location.href = `${import.meta.env.BASE_URL}act-as#t=${encodeURIComponent(data.token)}`
  } catch (e) {
    tab.close()
    throw e
  }
}

// Ends an act-as tab: signs out of that tab only (its sign-in lives in this
// tab's sessionStorage), then closes it. If the browser won't let us close
// it, a reload brings back the admin's own sign-in.
export async function stopActAs() {
  await signOut(auth)
  sessionStorage.removeItem(ACT_AS_FLAG)
  window.close()
  window.location.href = import.meta.env.BASE_URL
}
