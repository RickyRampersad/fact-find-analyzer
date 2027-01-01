/**
 * samples: the type of policy from its plan code, and plain answers taken from Guardian Life's own contract wording for that type.
 *
 * WHY (Ricky Rampersad, 29 and 31 December 2026): "based on the policy numbers what type of policy it is ... would they like an update on
 * the policy ... we've attached the sample contract ... and answer any question".
 *
 * RULES
 *   Every answer below comes from the sample contract the client is sent, and names its clause. Nothing is advice, and nothing is about the
 *   client's own figures: those questions go to their agent. A plan with no sample here goes to the agent too.
 *   The PDFs are in samples-files.js, sealed with the desk's key, because this repository is public. They hold no client's details.
 *   Plan codes are the branch's own (the same names Salesforce gives them). Life Evolution changed in the years before 2010, so an older one has no sample.
 */
const TOPICS = ['What it pays', 'Limits to know', 'If I miss payment', 'Taking money out', 'My beneficiary', 'Making a claim', 'When it ends'];
const BEN = c => 'You can change your beneficiary at any time, unless the policy is under a trust or you have limited that right. It is done on Guardian Life\'s own form, and it counts only once Guardian Life has recorded it. If no beneficiary is named, the money goes to the policyowner or their estate. (Clauses ' + c + ')';
const PAID = 'within one calendar month after Guardian Life has satisfactory proof of what happened, of who is entitled to the money, and of the insured person\'s age';
const EVO = {
  miss: 'You have 30 days of grace for each payment. After that, if less than 24 months of premiums have been paid, the policy ends. If 24 months or more have been paid, the monthly charges keep coming out of the value you have built up, and the policy ends if that value runs out. A policy that ended can be brought back within 3 years, if Guardian Life\'s conditions are met, including proof of health and arrears. (Clauses 10 and 11)',
  out: 'You can give up the policy for its cash value, or take out some or all of the savings part, called the Saver Coverage. The cash value goes up and down with the fund, so it is not guaranteed. In the first 36 months no part of the cover premiums goes into the fund. Guardian Life may put off paying for up to 6 months. (Clauses 2, 7 and 18)',
  ends: 'On the maturity date in your schedule. Cover and premiums stop then. You can leave the value in the fund, take it in cash, or use it to buy an income for life. If you don\'t choose, it stays in the fund. The policy can also end early if its value can\'t pay the monthly charges. (Clauses 6 and 17)',
  ill: 'Benefits for illness or disablement have more limits. Nothing is payable if a listed illness first shows itself within 3 months of the start, and Guardian Life must be told within 6 months of the diagnosis.'
};
const PEN = { no: 'You can\'t cash in this policy or borrow against it, because of the rules for approved pension plans. You can stop paying and keep a smaller policy, called a paid-up policy. In the first 5 years a termination charge comes off the value first: 60% in year 1, falling to 20% in year 5. From year 6 there is none. (Clauses 24 and 25, and the schedule of charges)',
  miss: 'In the first 2 years you have 30 days of grace for each payment. After that, the policy becomes paid-up if it has built up enough value, and otherwise it ends. After the first 2 years, premiums may be paid at any time. (Clause 11)',
  ben: 'If you die before your pension starts, your beneficiary gets the value built up in the policy. If you die after it starts, but inside the guaranteed period you chose, they get the payments left in that period. You change your beneficiary on Guardian Life\'s own form, and it counts once Guardian Life has recorded it. (Clauses 6 and 21)' };
const pension = guar => ({
  'What it pays': 'It builds a pension. When your pension starts, you can take up to 25% of the value in cash, and the rest pays you an income for life, or for a guaranteed period of ' + guar + ' years. The income can stay level or grow by 5% a year. (Clause 22)',
  'Limits to know': 'The value follows the funds you choose, so it can go up and down. Each fund has its own guarantee, or none, shown in the policy. In the first 2 years 90% of each planned premium goes into the fund, 95% in the third year, and 100% after that. A policy fee comes out each month. If the pension would be under $500 a month, it is paid as one cash sum. (Clauses 4, 15 to 18)',
  'If I miss payment': PEN.miss, 'Taking money out': PEN.no, 'My beneficiary': PEN.ben,
  'Making a claim': 'Your pension starts ' + PAID + '. If you die first, the value is worked out on the day Guardian Life is told in writing. (Clauses 20 and 21)',
  'When it ends': 'Saving stops on the pension date in your policy, and your income starts. From age 50, you may choose another date in writing, up to age 70. (Clause 23)' });
const S = {
  flexi: { name: 'Flexi Term', year: 2020, t: {
    'What it pays': 'If the insured person dies before the expiry date, the sum assured is paid to the beneficiary. It is cover for a set time. (Clause 2)',
    'Limits to know': 'If the death is by suicide within 2 years of the start, or of the policy being brought back, the premiums paid are returned instead. Nothing is payable for a death caused by war or invasion. An untrue statement on the application can make the policy void, and that includes saying you don\'t smoke when you do. (Clauses 13 and 14)',
    'If I miss payment': 'You have 30 days of grace for each payment. After that the policy ends. It can be brought back within 3 years, if Guardian Life\'s conditions are met, including proof of health and arrears. (Clauses 5 and 6)',
    'Taking money out': 'The sample has no cash value and no loan. What it does have is a choice to change all or part of the cover to a whole life or endowment plan during the convertibility period, with no new proof of health. (Clause 17)',
    'My beneficiary': BEN('2 and 8'), 'Making a claim': 'It is paid ' + PAID + '. It can take longer if the application or the cause of death has to be looked into. (Clause 3)',
    'When it ends': 'On the expiry date in your schedule, or earlier if premiums are not paid. The sample shows no payment at the end if the insured person is still living. (Clauses 2 and 5)' } },
  xpress: { name: 'Xpress Life', year: 2020, t: {
    'What it pays': 'If the insured person dies, the beneficiary is paid. In the first policy year that is the premiums paid so far, in the second year half of the final sum assured, and from the third year all of it. (Clause 2 and the schedule)',
    'Limits to know': 'If the death is by suicide within 2 years of the start, the premiums paid are returned instead. Nothing is payable for a death caused by war or invasion. An untrue statement on the application can make the policy void. (Clauses 15 and 16)',
    'If I miss payment': 'You have 30 days of grace for each payment. After that the policy ends. Once 3 years of premiums have been paid, Guardian Life must first write to you and give you 28 days to pay. A policy that ended can be brought back within 3 years, if Guardian Life\'s conditions are met, including proof of health and arrears. (Clauses 7 and 8)',
    'Taking money out': 'Only in the 21st policy year. In that year you may end the policy and get back all the premiums paid for the life cover, without interest. At any other time it can\'t be cashed in. (Clause 3)',
    'My beneficiary': BEN('2 and 10'), 'Making a claim': 'It is paid ' + PAID + '. It can take longer if the application or the cause of death has to be looked into. (Clause 5)',
    'When it ends': 'Premiums for the life cover stop after the 20th policy year. The policy matures at the policy anniversary before age 100, and the sum assured is then paid in cash, less anything owed. (Clauses 3, 4 and 12)' } },
  econo: { name: 'Econolife', year: 2024, t: {
    'What it pays': 'The sum assured is paid to the beneficiary when a claim is approved. If yours is a "with profits" plan, bonuses may be added. (Clauses 4, 10 and 14)',
    'Limits to know': 'If the death is by suicide within 2 years of the start, or of the policy being brought back, only the reserve Guardian Life holds for it is payable. An untrue statement or something important left out can make the policy void. (Clauses 1 and 6)',
    'If I miss payment': 'You have 30 days of grace, and the cover stays in place for those days. If 2 full years are paid and there is a surrender value, you get one more month, with interest. After that, the surrender value can be used to pay the premiums as a loan until it runs out. Bringing back a policy that ended is Guardian Life\'s decision. (Clause 3)',
    'Taking money out': 'Once it has a cash value, you can cash it in, borrow against it, or stop paying and keep a smaller paid-up policy. Loans carry interest, and anything owed comes off what is paid. (Clauses 11, 12 and 13)',
    'My beneficiary': 'The beneficiary on record receives the money when a claim is approved. You change it on Guardian Life\'s own form. Once recorded, it counts from the day you signed. (Clause 14)',
    'Making a claim': 'It is paid ' + PAID + '. If premiums are paid monthly and death comes before 12 have been paid in that policy year, the rest of that year\'s premiums come off the claim. (Clauses 4 and 8)',
    'When it ends': 'The end date is in your own schedule, not in the sample wording. The policy can end earlier if premiums are not paid and there is no value left to cover them. (Clause 3)' } },
  lib: { name: 'Life Evolution Liberator', year: 2020, t: {
    'What it pays': 'If the insured person dies before the maturity date, the life cover and any savings part, called the Saver Coverage, go to the beneficiary. If your policy also has disability cover, that is paid to you for a permanent disablement or a listed critical illness. (Clauses 4 and 5)',
    'Limits to know': 'If the death is by suicide within 2 years of the start, or for a death caused by war, only a smaller amount is payable, based on the premiums paid or the value built up. ' + EVO.ill + ' From time to time Guardian Life reviews whether your premium is still enough for your cover. (Clauses 22 and 31, and the disability provisions)',
    'If I miss payment': EVO.miss, 'Taking money out': EVO.out, 'My beneficiary': BEN('4 and 24'),
    'Making a claim': 'It is paid ' + PAID + '. For an illness or disablement, use Guardian Life\'s own form with a certificate signed by the doctor. (Clause 8 and the disability provisions)',
    'When it ends': EVO.ends } },
  rej: { name: 'Life Evolution Rejuvenator', year: 2020, t: {
    'What it pays': 'It pays you, the policyowner, if the insured person has a listed critical illness and lives 30 days after it first shows itself, or is permanently disabled before age 60. If the insured person dies first, the value built up is paid. Any life cover is shown in your schedule. (Clauses 4 and 5)',
    'Limits to know': 'Nothing is payable if a listed illness first shows itself within 3 months of the start. Up to 3 months of premiums are returned instead. Disablement has its own list of causes that are not covered, such as racing, underwater work, or self-inflicted injury. (Clause 4)',
    'If I miss payment': EVO.miss, 'Taking money out': EVO.out, 'My beneficiary': 'The illness or disability benefit is paid to the policyowner. Any death benefit goes to the beneficiary on record. ' + BEN('4, 5 and 24'),
    'Making a claim': 'For a critical illness, Guardian Life must be told within 6 months of the first diagnosis. For disablement, tell them after 6 months and before one year. Use their own form, with a certificate signed by the doctor. (Clauses 4 and 32)',
    'When it ends': EVO.ends } },
  rejp: { name: 'Life Evolution Rejuvenator Plus', year: 2020, t: {
    'What it pays': 'It pays you, the policyowner, if the insured person has a listed critical illness and lives 30 days after it first shows itself, or is permanently disabled before age 60. If the insured person dies first, the disability cover ends and any savings part, called the Saver Coverage, is paid. Any life cover is shown in your schedule. (Clauses 4 and 5)',
    'Limits to know': 'Nothing is payable if a listed illness first shows itself within 3 months of the start. Up to 3 months of premiums are returned instead. There is also a list of causes that are not covered, such as racing, underwater work, or self-inflicted injury. (Clause 4)',
    'If I miss payment': 'You have 30 days of grace for each payment. After that the policy ends if it has no life cover, or if less than 24 months of premiums have been paid, and the value of any savings part is paid to you. If it has life cover and 24 months or more have been paid, the monthly charges keep coming out of the value until it runs out. (Clause 10)',
    'Taking money out': 'You can give up the policy for its cash value, or take out some or all of the savings part, called the Saver Coverage. The cash value goes up and down with the fund, so it is not guaranteed. (Clauses 2 and 7)',
    'My beneficiary': 'The illness or disability benefit is paid to the policyowner. Any death benefit goes to the beneficiary on record. ' + BEN('4, 5 and 24'),
    'Making a claim': 'For a critical illness, Guardian Life must be told within 6 months of the first diagnosis. For disablement, tell them after 6 months and before one year. Use their own form, with a certificate signed by the doctor. (Clauses 4 and 32)',
    'When it ends': EVO.ends } },
  lstyle: { name: 'Lifestyle Special Edition', year: 2019, t: pension('5, 10 or 15') },
  tophat: { name: 'TopHat Special Edition', year: 2019, t: pension('5, 10, 15 or 20') },
  sec: { name: 'Life Secure', year: 2020, t: {
    'What it pays': 'It builds a retirement income. On the maturity date you can take a tax-free lump sum, up to the limit the Board of Inland Revenue allows, and the rest pays you an income for life, or for a guaranteed 5, 10 or 15 years. All of each premium goes into your savings. (Clauses 16 and 22)',
    'Limits to know': 'Interest is set each January and added every month. What you have paid in, and the interest already added, are guaranteed. Moving or cashing in early has a charge: 50% in year 1, 40%, 30%, 20%, then 10% in year 5, 2.5% in years 6 to 10, and nothing after that. The charge also applies to each later increase from its own start. (Clauses 15 and 17, and the schedule of charges)',
    'If I miss payment': 'You have 30 days of grace. In the first 10 years Guardian Life writes to you, and you can pay what was missed, cash in, or stop paying and keep what you have. If you don\'t answer within 60 days, it becomes paid-up by itself, after the charge. (Clauses 12 and 13)',
    'Taking money out': 'You can cash it in only with approval from the Board of Inland Revenue, and taxes and the early charge may come off. You can also ask to move the value to another approved plan. (Clause 17)',
    'My beneficiary': 'If you die before the maturity date, your beneficiary gets the value of your savings. If you die later, but inside the guaranteed period you chose, the payments go on to the end of it. You change your beneficiary on Guardian Life\'s own form, and it counts once recorded. (Clauses 7 and 20)',
    'Making a claim': 'Your income starts ' + PAID + '. If you die first, the value is worked out on the day Guardian Life is told in writing. (Clauses 19 and 20)',
    'When it ends': 'Saving stops on the maturity date, and your income starts. The earliest is age 50, or 10 years after the policy starts if that is later, and the latest is age 70. After 10 years you can ask for another date in writing. (Clauses 4 and 23)' } },
  care: { name: 'LifeCare Provisor', year: 0, t: {
    'What it pays': 'It pays towards medical expenses for a covered injury or sickness, within the amounts in your own Schedule of Benefits. Your own schedule shows your share of each bill. (First page and Schedule of Benefits)',
    'Limits to know': 'Conditions you had before the policy started are limited, as the policy explains. Routine check-ups and mental health care are covered only if your schedule shows them. Maternity has a 12 month wait. Care that is not an emergency, like surgery, a hospital stay, or an MRI or CAT scan, needs approval before it is done. (Pre-certification, Maternity, and Limitations and Exclusions)',
    'If I miss payment': 'You have 31 days of grace after the first payment. If it is not paid in that time, the policy ends from the day it was due. Benefits are not paid during those days unless the policy is renewed. (Grace Period)',
    'Taking money out': 'The sample has no cash value and no loan. It is there for medical expenses.',
    'My beneficiary': 'The benefits are for the insured person and the dependants on the policy, and can\'t be passed to anyone else. A child stays covered to the end of the policy year in which they marry, turn 22, or turn 25 if they are a full-time student. (Benefits and Dependent Child Age Limit)',
    'Making a claim': 'Send it within 90 days of the treatment. You need a claim form filled in and signed by the doctor, and the original bills and receipts, not copies. For an emergency admission, tell Guardian Life within 2 business days. (Procedures for Claims)',
    'When it ends': 'It runs for 12 months at a time and renews when you pay the renewal premium. It can end if payment is missed, if the application was not correct, or if you live outside the Caribbean for more than 3 months in a policy year. (Term of the Policy and Termination)' } }
};
/* The plan code as the branch's list has it, with or without its spaces, and the year the policy was issued. id is '' when there is no sample for it. */
const NAMES = [[/^LB\d+1$|^LIFEV1$|^LF2EV1$/, 'Life Evolution'], [/^CRIEV1$/, 'Life Evolution Rejuvenator'], [/^CR\dRP1$|^CR\dEV1$/, 'Life Evolution Rejuvenator Plus'], [/^FC?N?T\d+$|^FNT\d+$/, 'Flexi Term'], [/^LS\d\d+$/, 'Lifestyle pension'], [/^TH\d+$/, 'TopHat'], [/^NLE1$/, 'Newlife 2000'], [/^LSE1$/, 'Lifestar 2000'], [/^R?PIM1$|^IPIM1$|^PIMU1$/, 'Individual Personal Investor'], [/^SOSA1$/, 'Student Opportunity Saver'], [/^PADD1$/, 'Personal Accident'], [/^LFSCC1$/, 'Life Secure'], [/^ECU\d+$/, 'Econolife']];
function plan(code, year) {
  const c = String(code || '').toUpperCase().replace(/\s/g, ''), y = Number(year) || 0;
  const id = /^(LIFEV1|LB(75|85|100)1)$/.test(c) ? (y >= 2010 ? 'lib' : '') : c === 'CRIEV1' ? (y >= 2010 ? 'rej' : '') : /^CR[23]EV1$/.test(c) ? 'rejp' : /^ECT(65|85)1$/.test(c) ? 'econo'
    : /^FCT\d+$/.test(c) ? 'flexi' : /^XL\d+$/.test(c) ? 'xpress' : { LSTYA1: 'lstyle', THATA1: 'tophat', LFSC1: 'sec', IHLCP1: 'care' }[c] || '';
  return { id, name: id ? S[id].name : (NAMES.find(([r]) => r.test(c)) || [])[1] || '' };
}
exports.TOPICS = TOPICS; exports.S = S; exports.plan = plan;
