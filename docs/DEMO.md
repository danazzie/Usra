# Usra MVP run-through (about 20 minutes)

Everything here is fictional: the family, clinics, pharmacy and insurer. Clinics reply through a simulation; nothing is sent to anyone.

**Before you start:** the server is running on the Mac (`cd server && npm run dev`), the app is open in Expo Go, and the phone is on the same Wi-Fi. If the demo has been used before, go to **Family → Start the demo again**.

1. **Sign in.** Enter `sara@usra-demo.test`. The 6-digit code appears in the server's window on the Mac.
2. **Today.** Three things need Sara's OK: Omar's dental check-up, her contact lenses and baby Layla's 12-month vaccines. Open **See week** to see everyone's calendar.
3. **Add a document.** Tap **Ask Usra or add a document → Try a sample → Omar's eyesight check letter**. The letter appears as a phone photo (tap it for full size), and in a few seconds Usra shows what it found, each item with the exact words from the letter. Untick anything you don't want, then **File these**. The appointment is now in the calendar.
4. **Ask Usra.** In the Usra tab, ask "What should Omar bring to his eye check?". The answer shows the lines from the letter it used. Try also:
   - "Should Mama take her Amlodipine at night?" → a question for a pharmacist, with what the record holds.
   - "Omar can't breathe" → call 999, nothing else.
   - "Book Omar a dentist" → it can't from the chat, and says where to do it.
5. **Book the dentist.** Back on Today, open **Omar · Dental check-up**. Compare the clinics (insurance network, travel time, slots, and clashes with the week), pick one, and read exactly what will be shared. **Press and hold** to book. It's added to the calendar with a reference.
6. **Approve, or not.** Open **Sara · Contact lenses**: try **Not now**, then come back from the Usra tab and approve it.
7. **Stop a call.** In the Usra tab, open **Hearing aid service for Mama**: **Stop this call**, then **Let Usra go ahead**, then **Call now (demo)**. The clinic offers two times; pick one and hold to book. Read the exchange.
8. **Records.** Family → Omar: allergies first, then the vaccination card, records by field, and the insurance card (number hidden until you tap).
9. **Vaccines and check-ups.** On Omar's page: chickenpox dose 2 is due. Every item is labelled **Demo: not yet reviewed by a clinician**, with its source. Try **Remind me** and **It's done: add the date**. On Mama's page: bowel screening. On Layla's (11 months): her egg allergy, and the vaccines coming up at 12 months.
10. **Privacy.** Sign out and sign in as `mama@usra-demo.test`. Mama sees her own record and the shared calendar, not Sara's allergy or Omar's record.

**Added since (about 5 minutes more):**

11. **Tell Usra.** On Today, tap the microphone, pick **After Mama's heart visit** and **Give it to Usra**. It becomes a visit, a blood pressure result and a follow-up, each with the words it came from. File them, or untick any.
12. **Don't forget.** On Today: a refill, an expiry date or a policy renewal. Try **Got it** and **Remind me**.
13. **Share with a doctor.** Omar's page → **Share with a doctor**: tick a letter and make the code. Scan it with another phone: only that letter opens, with no sign-in. Back in the app, see that it was opened, then **Cancel this link**.
14. **Who can see this.** Omar's page → **Change who sees it**, then **Activity** for everything that was opened or shared.

Afterwards: **Family → Start the demo again.**
