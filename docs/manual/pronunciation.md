# Pronunciation charts  *(admin)*

Admin for the public phonemic charts at `lenguax.com/pronunciation/`.
Open it from **Admin → Pronunciation Tool**. It has three tabs:
**Language Toggles**, **Audio Manager** and **Script Generator**.

The charts themselves (sounds, keywords, layout) are set in the
pronunciation app's code, not here. Each chart's **About this chart**
button explains the choices behind it.

## Showing or hiding a language

On **Language Toggles**, click a language's button to switch it between
**Active** and **Coming soon**. The change is live straight away; no
deploy is needed.

- **Active** languages appear on the charts home page and in the Compare
  page's menus.
- **Coming soon** languages are greyed out in their own section of the
  home page and can't be picked on the Compare page. A direct link to the
  chart (e.g. `/pronunciation/korean`) still works, so you can preview it.

If a toggle shows a red **Couldn't save** message, the change didn't go
through. Check that you're signed in as an admin.

## Getting recordings made

Work through one language at a time.

1. **Check the keywords first.** Ask a native speaker to look over the
   chart's example words. Changing a keyword after recording means
   recording it again, because the word's filename comes from the word.
2. **Download the pack.** On **Script Generator**, pick the language and
   the voice (female or male) and click **Download pack**. You get two
   files:
   - **Voice actor script** (`.txt`): every item numbered, with its IPA
     symbol, the example word in native script with its romanisation
     (e.g. **바다 bada**), and the isolated sound. The exact filename for
     each recording follows the →.
   - **Filename list** (`.csv`): one row per recording, for whoever edits
     and names the audio.
3. **Record.** For each item the actor says the word, then the sound.
   The script tells them exactly how to say each sound:
   - **p-uh**: most consonants, with a short "uh" after, because they
     can't be heard clearly alone.
   - **-s-**: sibilants (s, z, sh and similar), vowels and tones, said on
     their own.
   - **uh-ng**: ŋ (as in *sing*), with the "uh" before, because it never
     starts a word.
   - **a-pp-a**: long (double) consonants, held between two "a" vowels.
   - **a-n-pa**, **a-n-ta** …: the Japanese ん sounds, which only occur
     before another consonant or at the end of a word.
   - **NOTE** lines: a warning for that sound, e.g. which Russian consonant
     is hard and which is soft. Make sure the actor reads them.

   The chart shows the same thing: the extra sounds flash up next to the
   symbol when it plays. A word used for two sounds is listed once; the
   second item says it's already recorded.
4. **Name and upload.** Name each MP3 exactly as the script or CSV says,
   then upload it on **Audio Manager**. Names must match exactly or the
   chart won't find the file.

Download the pack again whenever a language's sounds or keywords change.
An old pack can have old filenames.

## Audio Manager

Lists every file in the `phoneme-audio/` storage folder. Filter by
language and voice, click **Refresh** after uploading, and use **Upload**
to add files.

Once a language's files are uploaded, the chart plays them with no
further setup. Charts start with the language's default voice. The
**Female / Male** switch only appears on a chart when both voices have
been uploaded for that language; until then the chart uses whichever
voice exists.

## Recording priorities

Suggested order: first the languages the Accent Course needs (British
English, Turkish, Mandarin, Brazilian Portuguese), then Spanish and
Arabic, then American and Australian English. French, Italian, Russian,
Japanese, Hindi and Korean are set to Coming soon until there's demand.
Record each language's default voice first.
