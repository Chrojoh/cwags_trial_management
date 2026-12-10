import fs from 'node:fs/promises';
import path from 'node:path';
// Keep this aligned with the bundled Codex runtime reported by
// `codex_app__load_workspace_dependencies`.  The previous version was a
// retired runtime path, which meant the training-video build could no longer
// start after a Codex update.
import { Presentation, PresentationFile } from 'file:///C:/Program%20Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1130-87-0_26.1130.87.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules/@oai/artifact-tool/dist/artifact_tool.mjs';

const root = process.cwd();
const assets = path.join(root, 'docs', 'secretary-manual-assets');
const buildDir = path.join(root, '.codex-build', 'secretary-training-video');
const outputDir = path.join(root, 'docs', 'training');
const outputPath = path.join(outputDir, 'CWAGS_Trial_Secretary_Video_Training.pptx');

const deck = Presentation.create({ slideSize: { width: 1280, height: 720 } });
const navy = '#18243A';
const orange = '#F05A0B';
const muted = '#526172';

function box(slide, text, left, top, width, height, style = {}) {
  const shape = slide.shapes.add({
    geometry: 'textbox', position: { left, top, width, height }, fill: 'none',
    line: { style: 'solid', fill: 'none', width: 0 },
  });
  shape.text = text;
  shape.text.style = { fontFamily: 'Aptos', color: navy, ...style };
  return shape;
}

async function image(slide, relative, position) {
  const file = path.join(assets, relative);
  try {
    const bytes = await fs.readFile(file);
    slide.images.add({
      blob: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
      contentType: 'image/png', fit: 'contain', position,
      alt: 'C-WAGS Trial Management screen capture',
    });
  } catch { /* Some installations may not include every manual image. */ }
}

async function writeBlob(file, blob) {
  await fs.writeFile(file, new Uint8Array(await blob.arrayBuffer()));
}

async function addSlide({ title, body, cue, narration, imageFile, compact = false, section }) {
  const slide = deck.slides.add();
  slide.background.fill = '#FFFDF8';
  box(slide, section || 'C-WAGS TRIAL SECRETARY TRAINING', 64, 35, 900, 24, {
    fontSize: '11pt', bold: true, color: orange,
  });
  box(slide, title, 64, 72, imageFile ? 510 : 1152, 82, {
    fontSize: compact ? '28pt' : '32pt', bold: true,
  });
  box(slide, body, 64, 176, imageFile ? 500 : 1030, 410, {
    fontSize: compact ? '17pt' : '19pt', color: navy, lineSpacing: 1.3,
  });
  if (imageFile) await image(slide, imageFile, { left: 610, top: 155, width: 610, height: 470 });
  box(slide, `RECORDING CUE: ${cue}`, 64, 640, 1150, 34, {
    fontSize: '11pt', bold: true, color: muted,
  });
  slide.speakerNotes.text = `Recording cue: ${cue}\n\nNarration:\n${narration}`;
  slide.speakerNotes.setVisible(true);
}

const slides = [
  {
    title: 'C-WAGS Trial Secretary Training',
    body: 'A complete walk-through of trial setup, public entry, live event work, financial tracking, and post-trial reporting.\n\nUse this as a screen-recording plan. Pause after each chapter to let a new secretary practise in a draft trial.',
    cue: 'Open the dashboard and introduce the training trial.',
    narration: 'This training follows the normal life of a C-WAGS trial, starting with a draft and ending with the official results export. Work in a practice trial when learning. Do not use an active trial for experiments.',
    imageFile: '01-secretary-dashboard.png', section: 'C-WAGS TRIAL MANAGEMENT'
  },
  {
    title: 'The secretary workflow',
    body: '1. Create the draft trial\n2. Select dates, classes, rounds, judges, prices, and capacity\n3. Prepare the application and premium\n4. Publish and distribute the entry link\n5. Manage entries, waitlists, payments, and changes\n6. Set running orders and print score sheets\n7. Enter results and prepare final paperwork',
    cue: 'Show the sidebar in its expanded state.',
    narration: 'The sidebar follows the trial workflow. Some tools support planning, others are for live event day or close-out. This order reduces missed setup steps.',
    imageFile: 'captured-2026-09-14/01-dashboard-expanded-sidebar.png', section: 'ORIENTATION'
  },
  {
    title: 'Create the trial record',
    body: 'Choose Create New Trial. Enter the trial name, club, venue name, full street address, trial type, and date range.\n\nEnter the actual venue address. The Premium map link uses this address. Confirm the trial time zone matches the trial location, not the secretary’s current location.',
    cue: 'Create a draft without publishing it.',
    narration: 'Start with a draft. Complete the name and venue information carefully because it appears in the premium, public entry form, and reports. A draft remains private while you build it.',
    imageFile: '02-create-trial-basic-info.png', section: '1. DRAFT SETUP'
  },
  {
    title: 'Select the trial days and start times',
    body: 'Select only the actual trial days inside the date range. Add a separate start time for each selected day when the schedule differs.\n\nUse Edit Days later to correct a date or add a day. Existing classes, rounds, and entries stay attached when a day moves.',
    cue: 'Select each day, then show the day-specific details.',
    narration: 'A multi-day league may have a different start time each day. Set it before building the premium so the public schedule is accurate.',
    imageFile: '04-select-trial-days.png', section: '1. DRAFT SETUP'
  },
  {
    title: 'Choose classes and levels',
    body: 'Add the offered C-WAGS classes for each day. “Classes selected” means class types, not the number of rounds.\n\nUse the standard C-WAGS class order. Keep classes that should appear together grouped consistently across the trial, premium, entry form, and reports.',
    cue: 'Choose the day and show the class selection screen.',
    narration: 'The class list creates the foundation for rounds, entry choices, score sheets, and the official results export. Review it before moving on.',
    imageFile: '05-choose-classes-and-levels.png', section: '1. DRAFT SETUP'
  },
  {
    title: 'Build rounds, judges, capacity, and prices',
    body: 'For every class, create the required rounds. Each round has its own judge, Regular fee, optional FEO fee, FEO availability, and maximum entries.\n\nCapacity belongs to each round. A full round sends later eligible selections to the waitlist automatically. Use TBA only temporarily and replace it before the trial.',
    cue: 'Open a class and add or edit its rounds.',
    narration: 'Rounds start at Round 1 and remain sequential. Each round owns its judge and capacity. Review FEO availability and price separately from the regular entry fee.',
    imageFile: '06-rounds-judges-and-reset.png', section: '1. DRAFT SETUP'
  },
  {
    title: 'Use the trial overview as a setup check',
    body: 'Review the trial overview before publishing:\n\n• correct selected days\n• correct classes and round numbers\n• judge names assigned\n• round capacity set where needed\n• Regular and FEO prices confirmed\n• entry opening and closing controls set',
    cue: 'Return to the trial overview and check each section.',
    narration: 'The overview is the best place to catch a missing judge, incorrect price, or accidental extra round before competitors see the trial.',
    imageFile: '07-trial-overview-draft.png', section: '1. DRAFT SETUP'
  },
  {
    title: 'Prepare the trial application',
    body: 'Complete the appropriate trial application before publishing. The application supports the approval process and should reflect the final dates, venue, classes, judges, and host details.\n\nKeep it in draft while corrections are still needed. Publish only after the application has the required approval.',
    cue: 'Open Trial Application and identify the correct application type.',
    narration: 'The application belongs before publication. The secretary can print or save it for submission, then return to the trial setup if approval requires a change.',
    imageFile: '20-trial-application.png', section: '2. APPROVAL AND PREMIUM'
  },
  {
    title: 'Build the premium',
    body: 'Use Premium Builder for the public event document. Confirm the venue address, schedule, judges, class grid, Regular and FEO prices, payment instructions, rules, contacts, map, and waiver.\n\nUse a saved club premium as a starting point when the club repeats the same venue, veterinarian, policies, or waiver language.',
    cue: 'Show Premium Builder and preview the PDF.',
    narration: 'The premium explains the trial. Review its PDF on a normal printer scale. Keep the waiver as its own final page and make sure the payment instructions are readable.',
    imageFile: '09-trial-overview-published.png', section: '2. APPROVAL AND PREMIUM'
  },
  {
    title: 'Publish, schedule opening, and share entry',
    body: 'After approval, mark the trial published. Set entries to open now or schedule the opening date and time in the trial’s time zone. The secretary may close entries when rounds are full.\n\nUse Copy Entry Link to distribute the public form. Test the link in a private browser window before sharing it.',
    cue: 'Show Publish, Entry Controls, and Copy Entry Link.',
    narration: 'Publishing makes the trial discoverable. Opening entries controls whether the public form accepts submissions. A published trial can remain closed until the scheduled opening time.',
    imageFile: '08-publish-and-entry-controls.png', section: '3. PUBLIC ENTRY'
  },
  {
    title: 'Offer a seminar with the trial',
    body: 'Use Seminar & Package Pricing to describe the instructor, location, handler-with-dog spaces, audit spaces, guest attendance, capacity, and each seat price.\n\nEnable the seminar only when its wording and prices are complete. Competitors can add a seminar seat while entering the trial. Guests outside C-WAGS can register for an approved handler or audit space.',
    cue: 'Open Seminar & Package Pricing. Enter the fictional seminar details, then save without publishing a real event.',
    narration: 'A seminar remains a separate registration within the same trial checkout. Set handler and audit spaces separately because handlers bring a dog while auditors attend without one. The secretary can allow guests from other organizations when the host chooses.',
    imageFile: '19-financial-summary.png', section: '3. PUBLIC ENTRY'
  },
  {
    title: 'Create variable pricing offers',
    body: 'Open Pricing Deals. Add only the offers the club intends to honour. A deal can reward a number of regular runs, runs in one class, selected days, the full trial, a league, an early-entry deadline, or a seminar package.\n\nChoose whether the deal applies by handler or dog, whether the reward is a dollar amount or percentage, and whether it can stack with another deal.',
    cue: 'Create a fictional two-run offer, then show the selected-class and seminar options.',
    narration: 'Give each offer a plain name that competitors will recognize. Select a class when the qualification is runs in one class. Before publishing, test a qualifying and non-qualifying entry so the checkout total and the financial summary agree.',
    imageFile: '19-financial-summary.png', section: '3. PUBLIC ENTRY'
  },
  {
    title: 'What the competitor sees',
    body: 'Competitors enter their C-WAGS number and registered email, then press Lookup. They must confirm that the returned handler name and dog are correct before choosing class selections. The form shows whether a selected round is available or waitlisted.\n\nA competitor waiting for a number may use the temporary-number option. When the official number arrives, the secretary can add it to the existing entry.',
    cue: 'Open the public link in a private window and show the confirmation page.',
    narration: 'The competitor enters their C-WAGS number and registered email, presses Lookup, and confirms that the returned handler name and dog are correct. Only then should they choose rounds. The public form provides the quoted entry total and a waitlisted selection shows the amount that would be due if promoted.',
    imageFile: '10-entry-management-one-entry.png', section: '3. PUBLIC ENTRY'
  },
  {
    title: 'Competitor lookup is required',
    body: 'Before an entry can be submitted, the competitor must enter the C-WAGS number and the email used for that dog, then select Lookup. Confirm the returned handler name and dog name before choosing rounds.\n\nThe form will not submit until lookup is complete. For a dog still waiting for a number, use the temporary-number path: email, phone number, and dog call name. Add the official number to that same entry when it arrives—do not create a duplicate entry.',
    cue: 'Point to C-WAGS Number Lookup, enter a number and email, press Lookup, then identify the returned handler and dog.',
    narration: 'Lookup is a required safety step, not an optional search. Enter the C-WAGS number and the email already used for that dog, then press Lookup. The competitor must check that the returned handler name and dog name are correct before selecting rounds or accepting the waiver. The form will not submit until this verification is complete. A dog awaiting its official number uses the temporary-number path with email, phone number, and call name, and the official number is later added to the existing entry.',
    imageFile: '10-entry-management-one-entry.png', section: '3. PUBLIC ENTRY'
  },
  {
    title: 'Manage and accept entries',
    body: 'Open Entries to review each dog’s selections. Confirm or manage status as your trial process requires. Edit selections only with the competitor’s authorization and preserve the reason where appropriate.\n\nPromote waitlisted selections in queue order. Capacity increases and promotions appear in the Activity Journal.',
    cue: 'Show an entry with Regular, FEO, and waitlisted selections.',
    narration: 'Entries can contain several rounds. The selection status, not just the parent entry, controls whether a dog has a place in a particular round.',
    imageFile: '12-entry-management-populated.png', section: '4. ENTRY MANAGEMENT'
  },
  {
    title: 'Changes, withdrawals, and deletion',
    body: 'Use Edit Entry to add or drop eligible selections. The confirmation view shows the current selections and new total.\n\nUse Delete Entry only when the record truly should be removed. The system requires two confirmations. Review payments first because deleted entries can affect how a handler payment is allocated.',
    cue: 'Demonstrate a safe class drop in a test entry.',
    narration: 'Keep a clear audit trail. The Activity Journal records selection changes and entry deletions so the secretary can explain what changed later.',
    imageFile: '23-entry-editing.png', section: '4. ENTRY MANAGEMENT'
  },
  {
    title: 'Financial Summary and payment tracking',
    body: 'Financial Summary groups entries by handler. Record payments against the handler balance, not only one dog. Review quoted fees awaiting acceptance separately from accepted entry fees.\n\nSet the C-WAGS fee per regular run in Break-Even Analysis. FEO runs do not add the C-WAGS run fee. Record waivers and judge or volunteer reduced rates deliberately.',
    cue: 'Show payment rows, the volunteer setting, and Break-Even Analysis.',
    narration: 'The financial area answers three questions: what competitors owe, what has been received, and what the host expects to owe C-WAGS. The activity journal records payment and waiver actions.',
    imageFile: '19-financial-summary.png', section: '5. FINANCIALS'
  },
  {
    title: 'Customize the running order',
    body: 'In Running Order & Score Entry, choose a class and round. Reorder dogs by drag-and-drop or the arrow controls. The saved running order drives the ringside list and score-sheet order.\n\nUse Add Entry for legitimate day-of additions. Verify the class, round, dog, entry type, and payment before adding a dog.',
    cue: 'Move two dogs, save, and show the new order.',
    narration: 'Do this before printing score sheets. The same order should appear on the sheet the judge uses and in the score entry screen.',
    imageFile: '14-running-order-capacity-waitlist.png', section: '6. EVENT DAY'
  },
  {
    title: 'Event-day entry corrections',
    body: 'Open the selected dog’s action menu in Running Order & Score Entry. You can switch Regular ↔ FEO for that selected round. Switching to FEO is allowed only when that round has FEO enabled; the round’s FEO or Regular price is applied.\n\nSubstitute Dog requires the replacement C-WAGS number. It is permitted only when the middle four handler digits match: YY-HHHH-DD. The same running position is retained. Do not substitute after scores have been recorded.\n\nRemove Entry permanently removes that selected round and its scores. Use it only when the round truly should be removed.',
    cue: 'Open a dog action menu. Point out Switch to FEO / Regular, Substitute Dog, and Remove Entry without performing a real change.',
    narration: 'The action menu is for controlled event-day corrections. Switch a single selection between Regular and FEO only when the round offers FEO; the program applies that round’s corresponding fee. For a substitute, enter the replacement C-WAGS number. The system compares the middle four handler digits in the format year, handler number, dog number. Both dogs must have the same handler number. A valid substitution retains the running position, but should be completed before any score is recorded. Remove Entry is not a harmless hide command: it permanently removes that selected round and its score, if one exists. Use it only after confirming the intended correction.',
    imageFile: '14-running-order-capacity-waitlist.png', section: '6. EVENT DAY'
  },
  {
    title: 'Export the correct score sheets',
    body: 'Select the trial day before exporting. Scent offers one round per sheet or two rounds per sheet. Two-round Scent sheets combine only consecutive rounds of the same class with the same judge.\n\nRally and Obedience export one participant per page. Rally can temporarily include a course map upload. Games score sheets are not produced by the program.',
    cue: 'Choose a day and compare the Scent layout options.',
    narration: 'Print only after the running order is final. A long class name and judge name shrink to fit their heading cells so the printed sheet stays readable.',
    imageFile: '25-score-sheet-export-day-selection.png', section: '6. EVENT DAY'
  },
  {
    title: 'Give each obedience judge a planning link',
    body: 'In Obedience Class Plans, select a judge and create the private planning link. The link includes only that judge’s assigned Obedience rounds. Do not send it to anyone else.\n\nThe judge may arrange permitted exercises, save a draft, and submit the plan. Rule-locked exercises keep their required position and the checklist explains what is still incomplete.',
    cue: 'Create a test link, open it in a separate browser window, and show the judge checklist without revealing another judge’s rounds.',
    narration: 'The judge proposes the order. The secretary remains responsible for review and final approval. The judge link does not expose the full trial or another judge’s plan.',
    imageFile: '25-score-sheet-export-day-selection.png', section: '6. EVENT DAY'
  },
  {
    title: 'Approve the judge plan before printing',
    body: 'Return to Obedience Class Plans. Select the round, review the submitted order and the Score Sheet Readiness checklist, then finalize it for printing.\n\nAfter all required plans are finalized, return to Running Order & Score Entry and export the official sheets. The finalization buttons turn dark blue to show the saved state.',
    cue: 'Show Save Draft, Mark Submitted, Finalize for Printing, and the link back to the running order page.',
    narration: 'A plan must satisfy its rule checks before finalization. Finalizing tells the secretary that the official score sheet can now use the approved exercise order.',
    imageFile: '25-score-sheet-export-day-selection.png', section: '6. EVENT DAY'
  },
  {
    title: 'Enter results from the completed sheets',
    body: 'Use Score Entry by selected round or score-sheet view. Enter the results in the same saved running order. Mark absences, FEO handling, pass or fail, numerical scores, scent details, faults, and times as appropriate for the discipline.\n\nSave each completed section and confirm the result appears before leaving the screen.',
    cue: 'Enter one test result and show the saved state.',
    narration: 'Score entry writes to the exact selection and round shown on the screen. Do not enter a score into another round just because the same dog appears there.',
    imageFile: '15-score-entry-blank.png', section: '7. RESULTS'
  },
  {
    title: 'Review recorded scores and titles',
    body: 'Review the completed score display for missing results, incorrect statuses, and obvious data-entry errors. Use Close to Titles and Award Confirmations as planning and verification tools before results are posted to the tracker.\n\nThose title tools use tracker totals, so their information may change after official tracking updates.',
    cue: 'Show completed score entry, then the title verification tool.',
    narration: 'Use these tools to identify possible awards or titles. Verify official requirements before announcing winners.',
    imageFile: '16-score-entry-completed.png', section: '7. RESULTS'
  },
  {
    title: 'Judge signature sheets by trial day',
    body: 'From Running Order & Score Entry, choose Judge Signature Sheets and select the trial date. The PDF includes only the classes and rounds that each judge performed on that day.\n\nPrint the date-specific pages for signatures. A multi-day judge receives separate day pages.',
    cue: 'Select a day and open the signature-sheet PDF.',
    narration: 'The judge signature documents support the class results report. Check the listed classes before handing the page to the judge.',
    imageFile: '24-running-order-with-results.png', section: '8. POST-TRIAL'
  },
  {
    title: 'Export the official summary and close the trial',
    body: 'Use Summary to export the official Excel results workbook. Review class rows, judges, dates, registrations, and recorded results.\n\nUse Post-Trial Submission Package for a readiness review, signature pages, and supporting documents. Keep the exported workbook, signatures, payment records, and any required C-WAGS paperwork together.',
    cue: 'Export Summary Excel and open the readiness package.',
    narration: 'The export is a final review point. Correct data in the program, then export a fresh workbook. Do not manually alter official results without checking the source record.',
    imageFile: '26-summary-export-overview.png', section: '8. POST-TRIAL'
  },
  {
    title: 'Secretary close-out checklist',
    body: 'Before submission, confirm:\n\n• all required rounds have results\n• judges and dates are correct\n• signature sheets match each judge’s day\n• the official Excel summary is current\n• payments, waivers, and C-WAGS run fees reconcile\n• the Activity Journal explains important changes\n• the club retains its premium, application, score sheets, and final exports',
    cue: 'Return to the trial overview and review the close-out tools.',
    narration: 'A careful close-out prevents the most common corrections: missing scores, wrong judge assignments, old exports, or unexplained financial differences. Keep the trial record intact for future reference.',
    imageFile: '17-activity-journal.png', section: '8. POST-TRIAL'
  },
];

for (const slide of slides) await addSlide(slide);

await fs.mkdir(buildDir, { recursive: true });
await fs.mkdir(outputDir, { recursive: true });
const renderDir = path.join(buildDir, 'renders');
await fs.mkdir(renderDir, { recursive: true });
for (const [index, slide] of deck.slides.items.entries()) {
  // Native 3840 × 2160 slide images preserve readable text on a TV or projector.
  await writeBlob(path.join(renderDir, `slide-${String(index + 1).padStart(2, '0')}.png`), await slide.export({ format: 'png', scale: 3 }));
}
const draftPath = path.join(buildDir, 'candidate.pptx');
await (await PresentationFile.exportPptx(deck)).save(draftPath);
await fs.copyFile(draftPath, outputPath);
console.log(JSON.stringify({ outputPath, slideCount: deck.slides.items.length }));
