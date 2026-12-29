/**
 * agents: whose name, and whose photo, a client sees at the start of the service questionnaire.
 * The number is the agent's contact number on HELP 868. It opens nothing. Someone who isn't here is shown as "Your agent".
 * PHOTOS holds a small square PNG for each agent who has agreed to have it shown, as base64, by the same number. PNG, because the branch's script passes on only PNG pictures.
 */
const NAMES = {
  571301696: 'Ricky Rampersad', 582788784: 'Akaash Kalladeen', 573528779: 'Daniel Bhagwandas', 573526678: 'Darryl Manick', 573690580: 'Faizal Mohammed', 573529056: 'Fawwaz Mohamed',
  573527243: 'Felicia Rampersad', 573529445: 'Jamil Khan', 573527528: 'Joy Sammah', 573529153: 'Malcolm Sooknanan', 573526590: 'Meera Persad-Khan', 584559125: 'Narissa Mohammed',
  584401465: 'Neil Ramnanan', 609961608: 'Petra Chadee', 591531639: 'Premchand Dookran', 585422667: 'Rajiv Soodoo', 573767907: 'Randolph Gonzales', 609462912: 'Stephanie Rajkumar', 573527737: 'Varun Seegolam' };
const PHOTOS = {};
exports.PHOTOS = PHOTOS;
exports.agent = id => ({ name: NAMES[id] || '', photo: PHOTOS[id] || '' });
