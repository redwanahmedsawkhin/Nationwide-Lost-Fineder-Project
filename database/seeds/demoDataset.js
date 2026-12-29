'use strict';

/**
 * Nationwide Realistic Demo Dataset for LostFinder Bangladesh.
 * - 10 fictional demo users (reserved @example.com & @lostfinder.bd demo emails)
 * - 22 Lost Reports + 22 Found Reports = 44 reports across all 8 Bangladesh Divisions
 * - Diverse everyday categories, authentic human-written descriptions, realistic 1..85 day dates
 * - Zero real personal IDs, phone numbers, or sensitive details in public fields
 */

const DEMO_USERS = [
  { full_name: 'Tanvir Rahman', email: 'tanvir.demo@lostfinder.bd', div: 'Dhaka', dist: 'Dhaka', verifiedEmail: 1, verifiedPhone: 1, status: 'email_verified' },
  { full_name: 'Nusrat Jahan', email: 'nusrat.demo@lostfinder.bd', div: 'Dhaka', dist: 'Faridpur', verifiedEmail: 1, verifiedPhone: 1, status: 'phone_verified' },
  { full_name: 'Kamrul Hasan', email: 'kamrul.demo@lostfinder.bd', div: 'Chattogram', dist: 'Chattogram', verifiedEmail: 1, verifiedPhone: 1, status: 'identity_verified' },
  { full_name: 'Farhana Akter', email: 'farhana.demo@lostfinder.bd', div: 'Sylhet', dist: 'Sylhet', verifiedEmail: 1, verifiedPhone: 0, status: 'email_verified' },
  { full_name: 'Mehedi Hasan', email: 'mehedi.hasan@example.com', div: 'Rajshahi', dist: 'Rajshahi', verifiedEmail: 1, verifiedPhone: 1, status: 'phone_verified' },
  { full_name: 'Sadia Afrin', email: 'sadia.afrin@example.com', div: 'Khulna', dist: 'Khulna', verifiedEmail: 1, verifiedPhone: 0, status: 'email_verified' },
  { full_name: 'Rafiqul Islam', email: 'rafiqul.islam@example.com', div: 'Barishal', dist: 'Barishal', verifiedEmail: 1, verifiedPhone: 1, status: 'phone_verified' },
  { full_name: 'Tasnim Tabassum', email: 'tasnim.tabassum@example.com', div: 'Rangpur', dist: 'Rangpur', verifiedEmail: 1, verifiedPhone: 0, status: 'email_verified' },
  { full_name: 'Mahmudul Karim', email: 'mahmudul.karim@example.com', div: 'Mymensingh', dist: 'Mymensingh', verifiedEmail: 1, verifiedPhone: 1, status: 'phone_verified' },
  { full_name: 'Sumaiya Chowdhury', email: 'sumaiya.chowdhury@example.com', div: 'Chattogram', dist: "Cox's Bazar", verifiedEmail: 1, verifiedPhone: 1, status: 'email_verified' }
];

// 22 Lost Item Reports across all 8 Divisions (first 3 match existing seeded items so they get upgraded with photos instead of duplicated!)
const DEMO_LOST_REPORTS = [
  // Existing 3 upgraded with photos
  {
    user: 'tanvir.demo@lostfinder.bd',
    category: 'mobile-phones',
    item_name: 'Black Samsung Galaxy A54 Smartphone',
    brand: 'Samsung', model: 'Galaxy A54', color: 'Black',
    description: 'Lost my matte black Samsung Galaxy A54 smartphone with a dark silicone back cover while boarding a bus near Faridpur Bus Terminal.',
    unique_characteristics: 'Tiny crack on bottom-left screen protector, blue university sticker inside case',
    div: 'Dhaka', dist: 'Faridpur', upa: 'Faridpur Sadar',
    location: 'Near Faridpur Bus Terminal Ticket Counter',
    daysAgo: 3, time: '18:30', status: 'published',
    image: 'demo-04-samsung-a54-black.jpg'
  },
  {
    user: 'tanvir.demo@lostfinder.bd',
    category: 'wallets',
    item_name: 'Brown Apex Leather Bi-Fold Wallet',
    brand: 'Apex', model: 'Classic Bi-Fold', color: 'Brown',
    description: 'Misplaced my brown leather wallet after paying for a rickshaw near Dhanmondi 27 and Satmasjid Road. Contains important university library card.',
    unique_characteristics: 'Slightly worn stitching near the inner coin pocket',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Dhanmondi',
    location: 'Dhanmondi 27 Satmasjid Road',
    daysAgo: 5, time: '15:00', status: 'published',
    image: 'demo-09-wallet-brown-leather.jpg'
  },
  {
    user: 'farhana.demo@lostfinder.bd',
    category: 'laptops',
    item_name: 'Silver HP Pavilion 15 Laptop',
    brand: 'HP', model: 'Pavilion 15', color: 'Silver',
    description: 'Left my silver HP Pavilion 15 laptop sleeve inside a CNG auto-rickshaw traveling from Zindabazar to Amberkhana, Sylhet.',
    unique_characteristics: 'Small green university department sticker near the palm rest and minor lid scratch',
    div: 'Sylhet', dist: 'Sylhet', upa: 'Sylhet Sadar',
    location: 'Zindabazar to Amberkhana Route',
    daysAgo: 6, time: '17:45', status: 'published',
    image: 'demo-05-hp-pavilion-silver.jpg'
  },

  // 19 Brand-New Realistic Nationwide Lost Reports
  {
    user: 'tanvir.demo@lostfinder.bd',
    category: 'mobile-phones',
    item_name: 'Black Samsung Galaxy S24 lost near Dhanmondi Lake',
    brand: 'Samsung', model: 'Galaxy S24', color: 'Black',
    description: 'I may have left my black Samsung Galaxy S24 near the walking area around Dhanmondi Lake. It has a transparent protective case. I last remember using it while sitting on a wooden bench near Rabindra Sarobar. If anyone has found it, please submit a report or claim through LostFinder.',
    unique_characteristics: 'Transparent case with slight yellowing around the volume buttons',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Dhanmondi',
    location: 'Dhanmondi Lake Rabindra Sarobar Walking Track',
    daysAgo: 2, time: '17:20', status: 'published',
    image: 'demo-01-samsung-s24-black.jpg'
  },
  {
    user: 'nusrat.demo@lostfinder.bd',
    category: 'mobile-phones',
    item_name: 'Blue Apple iPhone 15 misplaced at Gulshan 2 Cafe',
    brand: 'Apple', model: 'iPhone 15', color: 'Blue',
    description: 'Accidentally left my pastel blue iPhone 15 on a corner table at a coffee shop near Gulshan 2 Circle after a team lunch. The phone was on silent mode with a matte screen guard.',
    unique_characteristics: 'Small circular magnetic ring on the back of the clear cover',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Gulshan',
    location: 'Gulshan 2 Circle Cafe Area',
    daysAgo: 4, time: '14:15', status: 'published',
    image: 'demo-02-iphone-15-blue.jpg'
  },
  {
    user: 'tanvir.demo@lostfinder.bd',
    category: 'tablets',
    item_name: 'Space Grey iPad Air with Navy Folio Cover',
    brand: 'Apple', model: 'iPad Air 5th Gen', color: 'Grey',
    description: 'Left my space grey iPad Air inside its navy magnetic folio cover on a commuter bus heading toward Uttara Sector 7. I use it every day for class notes and design sketches.',
    unique_characteristics: 'Tiny scuff on the bottom corner of the navy cover',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Uttara',
    location: 'Uttara Sector 7 Bus Stoppage',
    daysAgo: 9, time: '19:10', status: 'published',
    image: 'demo-08-ipad-air-spacegrey.jpg'
  },
  {
    user: 'nusrat.demo@lostfinder.bd',
    category: 'documents',
    item_name: 'Blue Plastic Folder with University Admission Documents',
    brand: 'Matador', model: 'A4 Snap Folder', color: 'Blue',
    description: 'Dropped a translucent blue A4 button folder while hurrying toward the gate near Jahangirnagar University, Savar. It holds academic transcripts and admission photocopies needed for enrollment.',
    unique_characteristics: 'Small white label sticker peeled halfway off the top right corner',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Savar',
    location: 'Jahangirnagar University Dairy Gate',
    daysAgo: 7, time: '10:30', status: 'published',
    image: 'demo-30-folder-admission-docs.jpg'
  },
  {
    user: 'tanvir.demo@lostfinder.bd',
    category: 'bags',
    item_name: 'Dark Charcoal Cabin Trolley Suitcase at Kamalapur',
    brand: 'President', model: '20-Inch Cabin', color: 'Grey',
    description: 'Misplaced a compact charcoal hardshell cabin trolley near Platform 3 waiting seats at Kamalapur Railway Station while helping an elderly relative board the intercity train.',
    unique_characteristics: 'Woven green ribbon tied around the top carry handle',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Motijheel',
    location: 'Kamalapur Railway Station Platform 3',
    daysAgo: 14, time: '07:40', status: 'published',
    image: 'demo-16-luggage-cabin-suitcase.jpg'
  },
  {
    user: 'kamrul.demo@lostfinder.bd',
    category: 'laptops',
    item_name: 'Dark Grey Dell Inspiron Laptop at Chattogram Bus Terminal',
    brand: 'Dell', model: 'Inspiron 15', color: 'Grey',
    description: 'Left my dark grey Dell Inspiron laptop along with its black charger in a small sleeve at the waiting area near Chattogram Kotwali bus counter while picking up tickets.',
    unique_characteristics: 'Slight wear on the spacebar key and a small rubber foot missing underneath',
    div: 'Chattogram', dist: 'Chattogram', upa: 'Kotwali',
    location: 'New Market & Kotwali Bus Counter Area',
    daysAgo: 8, time: '16:00', status: 'published',
    image: 'demo-06-dell-inspiron-grey.jpg'
  },
  {
    user: 'sumaiya.chowdhury@example.com',
    category: 'electronics',
    item_name: 'Canon EOS DSLR Camera lost near Kolatoli Beach',
    brand: 'Canon', model: 'EOS 200D II', color: 'Black',
    description: 'Lost my black Canon DSLR camera with the standard 18-55mm kit lens near a seating shed close to Kolatoli Mor in Coxs Bazar during sunset photography. It has cherished family travel photos on the memory card.',
    unique_characteristics: 'Woven black-and-red neck strap with a small lens cap keeper cord',
    div: 'Chattogram', dist: "Cox's Bazar", upa: "Cox's Bazar Sadar",
    location: 'Kolatoli Beach Road Seating Area',
    daysAgo: 11, time: '18:05', status: 'published',
    image: 'demo-22-camera-canon-dslr.jpg'
  },
  {
    user: 'kamrul.demo@lostfinder.bd',
    category: 'clothing',
    item_name: 'Folded Dark Indigo Denim Jacket at Mohipal Bus Stand',
    brand: 'Aarong', model: 'Classic Denim', color: 'Blue',
    description: 'Forgot my dark indigo denim jacket folded over a plastic waiting chair near the Dhaka-bound bus counter at Mohipal, Feni during a quick tea break.',
    unique_characteristics: 'Brass snap buttons and a small embroidered patch inside the collar',
    div: 'Chattogram', dist: 'Feni', upa: 'Feni Sadar',
    location: 'Mohipal Highway Bus Stand Waiting Shed',
    daysAgo: 21, time: '20:15', status: 'closed',
    image: 'demo-40-jacket-denim-folded.jpg'
  },
  {
    user: 'mehedi.hasan@example.com',
    category: 'bags',
    item_name: 'Royal Blue Student Backpack lost near Rajshahi University',
    brand: 'Wildcraft', model: 'Campus 28L', color: 'Blue',
    description: 'I accidentally left my royal blue canvas student backpack near the Binodpur side main gate of Rajshahi University after evening classes. It has my course notebooks, calculator, and a rain cover.',
    unique_characteristics: 'Broken plastic pull-tab on the small front zip pocket replaced with a metal key ring',
    div: 'Rajshahi', dist: 'Rajshahi', upa: 'Motihar',
    location: 'Rajshahi University Main Gate & Binodpur Road',
    daysAgo: 4, time: '17:30', status: 'published',
    image: 'demo-12-backpack-blue-student.jpg'
  },
  {
    user: 'mehedi.hasan@example.com',
    category: 'laptops',
    item_name: 'Black Lenovo ThinkPad Laptop in Rajshahi Central Library',
    brand: 'Lenovo', model: 'ThinkPad T14', color: 'Black',
    description: 'Left my matte black Lenovo ThinkPad laptop at a study desk near Shaheb Bazar / Boalia reading room in Rajshahi after rushing out during rain.',
    unique_characteristics: 'Classic red TrackPoint nub and small scratch next to the USB-C charging port',
    div: 'Rajshahi', dist: 'Rajshahi', upa: 'Boalia',
    location: 'Shaheb Bazar Zero Point Study Center',
    daysAgo: 12, time: '16:40', status: 'published',
    image: 'demo-07-lenovo-thinkpad-black.jpg'
  },
  {
    user: 'mehedi.hasan@example.com',
    category: 'watches',
    item_name: 'Matte Black Smartwatch lost at Bogura Satmatha',
    brand: 'Amazfit', model: 'GTS 4 Mini', color: 'Black',
    description: 'The clasp on my black smartwatch came loose while walking around Satmatha market area in Bogura. It has a matte black silicone sport band.',
    unique_characteristics: 'Fine diagonal hairline mark near the top edge of the glass',
    div: 'Rajshahi', dist: 'Bogura', upa: 'Bogura Sadar',
    location: 'Satmatha Central Roundabout Market',
    daysAgo: 18, time: '19:00', status: 'published',
    image: 'demo-18-smartwatch-black-strap.jpg'
  },
  {
    user: 'sadia.afrin@example.com',
    category: 'electronics',
    item_name: 'Black Sony Wireless Over-Ear Headphones near KUET Gate',
    brand: 'Sony', model: 'WH-CH720N', color: 'Black',
    description: 'Left my matte black Sony over-ear headphones inside a soft cloth drawstring bag on a battery auto-rickshaw near KUET Gate, Khalishpur, Khulna.',
    unique_characteristics: 'Small white tape mark on the left earcup hinge',
    div: 'Khulna', dist: 'Khulna', upa: 'Khalishpur',
    location: 'KUET Gate Main Road, Khalishpur',
    daysAgo: 6, time: '18:20', status: 'published',
    image: 'demo-21-headphones-sony-black.jpg'
  },
  {
    user: 'sadia.afrin@example.com',
    category: 'accessories',
    item_name: 'Tortoiseshell Eyeglasses in Charcoal Hard Case',
    brand: 'Lenskart', model: 'Vincent Chase', color: 'Brown',
    description: 'Dropped my prescription tortoiseshell eyeglasses inside their dark grey hard case while boarding a bus at Sonadanga Bus Terminal, Khulna. Hard to study without them.',
    unique_characteristics: 'Blue microfiber cleaning cloth tucked inside the case',
    div: 'Khulna', dist: 'Khulna', upa: 'Sonadanga',
    location: 'Sonadanga Inter-District Bus Terminal',
    daysAgo: 15, time: '09:45', status: 'published',
    image: 'demo-36-eyeglasses-tortoise-case.jpg'
  },
  {
    user: 'sadia.afrin@example.com',
    category: 'keys',
    item_name: 'Motorcycle Ignition Key with Brown Leather Loop',
    brand: 'Honda', model: 'CB Hornet Key', color: 'Black',
    description: 'Lost my black motorcycle ignition key attached to a stitched brown leather keychain loop near Doratana Mor in Jashore while buying groceries.',
    unique_characteristics: 'Small silver whistle clip attached alongside the leather loop',
    div: 'Khulna', dist: 'Jashore', upa: 'Jashore Sadar',
    location: 'Doratana Intersection Commercial Area',
    daysAgo: 10, time: '11:30', status: 'published',
    image: 'demo-26-keys-motorcycle-fob.jpg'
  },
  {
    user: 'rafiqul.islam@example.com',
    category: 'jewelry',
    item_name: 'Minimalist Sterling Silver Ring lost at Barishal Launch Ghat',
    brand: 'Artisan', model: 'Solitaire Band', color: 'Silver',
    description: 'My silver ring slipped off near the passenger ticket lounge at Barishal Launch Ghat before evening departure. It has deep sentimental value to my family.',
    unique_characteristics: 'Tiny clear stone flush-set into a matte brushed band',
    div: 'Barishal', dist: 'Barishal', upa: 'Barishal Sadar',
    location: 'Barishal River Port Launch Ghat Lounge',
    daysAgo: 13, time: '19:30', status: 'published',
    image: 'demo-29-jewelry-silver-ring.jpg'
  },
  {
    user: 'rafiqul.islam@example.com',
    category: 'books',
    item_name: 'Tan Leather Personal Journal Diary at Kuakata Beach',
    brand: 'PaperCraft', model: 'A5 Elastic Journal', color: 'Brown',
    description: 'Left my tan leather-bound travel diary with a black elastic strap on a wooden bench near Kuakata beach promenade. Contains months of personal sketches and trip notes.',
    unique_characteristics: 'Dried leaf bookmark placed near the middle pages',
    div: 'Barishal', dist: 'Patuakhali', upa: 'Kalapara',
    location: 'Kuakata Sea Beach Zero Point Bench',
    daysAgo: 26, time: '16:50', status: 'closed',
    image: 'demo-34-diary-leather-journal.jpg'
  },
  {
    user: 'farhana.demo@lostfinder.bd',
    category: 'watches',
    item_name: 'Silver Casio Analog Wristwatch lost at Sylhet Railway Station',
    brand: 'Casio', model: 'Enticer MTP', color: 'Silver',
    description: 'Lost my stainless steel silver Casio wristwatch near the main ticket queue at Sylhet Railway Station in Dakshin Surma. It was a graduation gift from my father.',
    unique_characteristics: 'Slight scratch across the clasp and dark navy dial face',
    div: 'Sylhet', dist: 'Sylhet', upa: 'Dakshin Surma',
    location: 'Sylhet Railway Station Ticket Counter',
    daysAgo: 7, time: '08:15', status: 'published',
    image: 'demo-17-casio-watch-silver.jpg'
  },
  {
    user: 'tasnim.tabassum@example.com',
    category: 'jewelry',
    item_name: 'Traditional Engraved Gold Bangle lost at Jahaj Company Mor',
    brand: 'Traditional', model: 'Engraved Churi', color: 'Gold',
    description: 'One of my engraved gold bangles slipped off while exiting a shopping arcade near Jahaj Company Mor in Rangpur. Please contact through LostFinder if found.',
    unique_characteristics: 'Fine diamond-cut floral pattern along the outer rim',
    div: 'Rangpur', dist: 'Rangpur', upa: 'Rangpur Sadar',
    location: 'Jahaj Company Mor Shopping Arcade',
    daysAgo: 16, time: '15:25', status: 'published',
    image: 'demo-28-jewelry-gold-bangle.jpg'
  },
  {
    user: 'mahmudul.karim@example.com',
    category: 'watches',
    item_name: 'Gold-Rimmed Watch with Brown Leather Strap at Mymensingh Town Hall',
    brand: 'Titan', model: 'Classic Dress', color: 'Gold',
    description: 'Misplaced my gold-toned Titan wristwatch with a stitched brown leather strap after an evening cultural program near Town Hall Mor, Mymensingh.',
    unique_characteristics: 'Extra punch hole made manually on the leather strap',
    div: 'Mymensingh', dist: 'Mymensingh', upa: 'Mymensingh Sadar',
    location: 'Town Hall Mor Cultural Auditorium Area',
    daysAgo: 19, time: '20:00', status: 'published',
    image: 'demo-19-watch-leather-gold.jpg'
  }
];

// 22 Found Item Reports across all 8 Divisions (first 2 match existing seeded items so they get upgraded with photos!)
const DEMO_FOUND_REPORTS = [
  // Existing 2 upgraded with photos
  {
    user: 'nusrat.demo@lostfinder.bd',
    category: 'mobile-phones',
    item_name: 'Samsung Galaxy A54 Phone',
    brand: 'Samsung', model: 'Galaxy A54', color: 'Black',
    description: 'Found a black Samsung smartphone in a silicone cover near the waiting bench at Faridpur Bus Terminal. Kept safely for the rightful owner.',
    div: 'Dhaka', dist: 'Faridpur', upa: 'Faridpur Sadar',
    location: 'Faridpur Bus Terminal Waiting Area',
    daysAgo: 3, time: '19:15', status: 'published',
    image: 'demo-04-samsung-a54-black.jpg', // will actually use distinct demo-41 or keep pair? Use unique image demo-41 for silver phone and keep demo-04? Wait: let's keep every report with a UNIQUE image!
    uniqueImageOverride: 'demo-41-smartphone-oppo-silver.jpg',
    privateDetails: { hidden: 'Small crack at bottom-left of screen protector', markings: 'Blue sticker inside back cover', internal: 'River boat wallpaper' },
    questions: [{ q: 'What sticker is inside the back cover?', a: 'Blue university sticker' }]
  },
  {
    user: 'kamrul.demo@lostfinder.bd',
    category: 'bags',
    item_name: 'Navy Blue Laptop Backpack',
    brand: 'Dell', model: 'Essential 15', color: 'Blue',
    description: 'Found a navy blue laptop backpack left on a tea stall bench near GEC Circle, Chattogram. Contains academic notebooks and a charger.',
    div: 'Chattogram', dist: 'Chattogram', upa: 'Panchlaish',
    location: 'GEC Circle Main Road, Panchlaish',
    daysAgo: 5, time: '11:30', status: 'published',
    image: 'demo-14-backpack-navy-laptop.jpg',
    privateDetails: { hidden: 'Brass compass keychain on inner zipper', internal: 'Engineering notebook inside' },
    questions: [{ q: 'What keychain is attached to the inner compartment zipper?', a: 'Brass compass keychain' }]
  },

  // 20 Brand-New Realistic Nationwide Found Reports
  {
    user: 'mehedi.hasan@example.com',
    category: 'electronics',
    item_name: 'Black Wireless Earbuds found near Bashundhara City',
    brand: 'Soundcore', model: 'R50i', color: 'Black',
    description: 'Found a matte black pair of wireless earbuds inside their charging case on a seating bench near the food court area of Bashundhara City / Panthapath. Kept safely so the owner can verify and collect.',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Dhanmondi',
    location: 'Panthapath & Bashundhara City Food Court Area',
    daysAgo: 2, time: '16:45', status: 'published',
    image: 'demo-20-earbuds-black-case.jpg',
    privateDetails: { hidden: 'Small metallic dot sticker on the underside of the case', internal: 'Left earbud has medium silicone tip' },
    questions: [{ q: 'What small mark or sticker is on the underside of the charging case?', a: 'Metallic dot sticker' }]
  },
  {
    user: 'rafiqul.islam@example.com',
    category: 'wallets',
    item_name: 'Maroon Leather Ladies Purse found at Mirpur 10 Market',
    brand: 'Bata', model: 'Clutch Wallet', color: 'Red',
    description: 'A maroon textured leather clutch purse was found near a shoe shop counter at Mirpur 10 Roundabout. It contains a few everyday cards and small items. Please submit a claim describing the inside contents.',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Mirpur',
    location: 'Mirpur 10 Roundabout Shopping Area',
    daysAgo: 6, time: '18:10', status: 'published',
    image: 'demo-11-purse-maroon-ladies.jpg',
    privateDetails: { hidden: 'Small folded shopping receipt and green hair clip inside', markings: 'Silver zipper tassel' },
    questions: [{ q: 'What small personal accessory is tucked inside the zip pocket?', a: 'Green hair clip' }]
  },
  {
    user: 'mahmudul.karim@example.com',
    category: 'accessories',
    item_name: 'Compact Black Folding Umbrella found at Shahbagh Mor',
    brand: 'Atlas', model: '3-Fold Travel', color: 'Black',
    description: 'Picked up a neat compact matte black folding umbrella left on a bench outside the public library gate near Shahbagh Mor after a sudden shower.',
    div: 'Dhaka', dist: 'Dhaka', upa: 'Shahbagh',
    location: 'Shahbagh Public Library Front Bench',
    daysAgo: 10, time: '17:00', status: 'published',
    image: 'demo-35-umbrella-black-compact.jpg',
    privateDetails: { hidden: 'Small yellow thread tied on the wrist strap loop' },
    questions: [{ q: 'What color thread is tied around the handle wrist loop?', a: 'Yellow thread' }]
  },
  {
    user: 'sadia.afrin@example.com',
    category: 'documents',
    item_name: 'Dark Brown Leather Card Holder found at Chashara',
    brand: 'Generic', model: 'Slim Card Sleeve', color: 'Brown',
    description: 'Found a slim dark brown leather card holder near the commuter bus stand at Chashara, Narayanganj. Keeping all cards strictly private until the rightful owner verifies ownership.',
    div: 'Dhaka', dist: 'Narayanganj', upa: 'Narayanganj Sadar',
    location: 'Chashara Bus Stand Footpath',
    daysAgo: 8, time: '09:20', status: 'published',
    image: 'demo-31-cardholder-leather-id.jpg',
    privateDetails: { hidden: 'Contains a transport pass and two institutional cards (kept confidential)' },
    questions: [{ q: 'How many cards are inside the leather holder and what color is the top card?', a: 'Three cards, blue top card' }]
  },
  {
    user: 'tasnim.tabassum@example.com',
    category: 'other',
    item_name: 'Kids Blue Water Bottle & Lunch Box at Joydebpur',
    brand: 'RFL', model: 'School Combo', color: 'Blue',
    description: 'Found a sky-blue insulated stainless steel children water bottle along with a tidy blue-and-yellow school lunch box on a bench outside Joydebpur Railway Station, Gazipur.',
    div: 'Dhaka', dist: 'Gazipur', upa: 'Gazipur Sadar',
    location: 'Joydebpur Railway Station Front Bench',
    daysAgo: 12, time: '13:15', status: 'published',
    image: 'demo-39-bottle-kids-lunchbox.jpg',
    privateDetails: { hidden: 'Cartoon rocket sticker under the lunch box lid' },
    questions: [{ q: 'What sticker is pasted inside the lid of the lunch box?', a: 'Rocket sticker' }]
  },
  {
    user: 'sumaiya.chowdhury@example.com',
    category: 'mobile-phones',
    item_name: 'Mint Green Xiaomi Smartphone found at CMCH Waiting Area',
    brand: 'Xiaomi', model: 'Redmi Note 13', color: 'Green',
    description: 'Found a mint green Xiaomi Android smartphone left on a waiting bench near the outpatient building at Chattogram Medical College Hospital, Panchlaish. Phone is kept charged for the owner.',
    div: 'Chattogram', dist: 'Chattogram', upa: 'Panchlaish',
    location: 'CMCH Outpatient Waiting Bench',
    daysAgo: 3, time: '11:45', status: 'published',
    image: 'demo-03-xiaomi-redmi-green.jpg',
    privateDetails: { hidden: 'Clear back film with tiny bubble near camera ring', internal: 'Lock screen shows mountain sunrise photo' },
    questions: [{ q: 'What image is shown on the lock screen wallpaper?', a: 'Mountain sunrise' }]
  },
  {
    user: 'kamrul.demo@lostfinder.bd',
    category: 'wallets',
    item_name: 'Black Leather Bi-Fold Wallet found near Cumilla Bus Counter',
    brand: 'Bata', model: 'Slim Leather', color: 'Black',
    description: 'A slim black leather mens wallet was found near the Dhaka-Chattogram bus counter at Shashongacha, Comilla. Owner can submit a claim and confirm the private contents to recover it safely.',
    div: 'Chattogram', dist: 'Comilla', upa: 'Comilla Adarsha Sadar',
    location: 'Shashongacha Bus Terminal Counter 4',
    daysAgo: 9, time: '14:50', status: 'published',
    image: 'demo-10-wallet-black-bifold.jpg',
    privateDetails: { hidden: 'Small folded pharmacy slip and two crisp foreign coins inside' },
    questions: [{ q: 'What unusual small items are kept in the hidden side pocket?', a: 'Two foreign coins' }]
  },
  {
    user: 'sumaiya.chowdhury@example.com',
    category: 'accessories',
    item_name: 'Black Aviator Sunglasses found near Sugandha Beach',
    brand: 'Ray-Ban Style', model: 'Classic Aviator', color: 'Black',
    description: 'Picked up a pair of black-frame aviator sunglasses left on a wooden deck railing near Sugandha Beach walkway in Coxs Bazar late afternoon.',
    div: 'Chattogram', dist: "Cox's Bazar", upa: "Cox's Bazar Sadar",
    location: 'Sugandha Beach Walkway Deck',
    daysAgo: 17, time: '17:55', status: 'published',
    image: 'demo-37-sunglasses-aviator-black.jpg',
    privateDetails: { hidden: 'Right nose pad slightly bent inward' },
    questions: [{ q: 'Which side nose pad has a slight bend?', a: 'Right side' }]
  },
  {
    user: 'tanvir.demo@lostfinder.bd',
    category: 'bicycles',
    item_name: 'Matte Grey & Teal Bicycle Helmet found near Padma Garden',
    brand: 'Duranta', model: 'Aero Vent', color: 'Grey',
    description: 'Found a clean matte charcoal-grey and teal ventilated cycling helmet left resting on the low boundary wall near Padma River promenade in Boalia, Rajshahi.',
    div: 'Rajshahi', dist: 'Rajshahi', upa: 'Boalia',
    location: 'Padma River Embankment Park, Boalia',
    daysAgo: 11, time: '07:10', status: 'published',
    image: 'demo-38-helmet-bicycle-matte.jpg',
    privateDetails: { hidden: 'Reflective triangle sticker added to the back dial' },
    questions: [{ q: 'What shape reflective sticker is attached on the back adjustment dial?', a: 'Triangle sticker' }]
  },
  {
    user: 'tasnim.tabassum@example.com',
    category: 'bags',
    item_name: 'Minimalist Black Commuter Backpack at Charmatha Bogura',
    brand: 'Xiaomi', model: 'City Backpack', color: 'Black',
    description: 'Found a minimalist matte black commuter backpack left near the bus departure bay at Charmatha Bus Terminal, Bogura. Contains a few everyday clothing items and chargers.',
    div: 'Rajshahi', dist: 'Bogura', upa: 'Bogura Sadar',
    location: 'Charmatha Central Bus Terminal Bay 2',
    daysAgo: 13, time: '12:25', status: 'published',
    image: 'demo-43-backpack-black-minimal.jpg',
    privateDetails: { hidden: 'Small silver safety pin clipped inside the top pocket lining' },
    questions: [{ q: 'What small metallic item is clipped inside the top pocket?', a: 'Silver safety pin' }]
  },
  {
    user: 'mehedi.hasan@example.com',
    category: 'bags',
    item_name: 'Blue Backpack found near Rajshahi University Campus',
    brand: 'Wildcraft', model: 'Campus 28L', color: 'Blue',
    description: 'A blue student backpack was found near the university campus bus stop at Motihar, Rajshahi. It contains a few ordinary study materials and notebooks. The owner can submit a claim and describe the identifying details to verify ownership.',
    div: 'Rajshahi', dist: 'Rajshahi', upa: 'Motihar',
    location: 'Rajshahi University Campus Bus Stop',
    daysAgo: 4, time: '18:20', status: 'published',
    image: 'demo-45-backpack-blue-campus.jpg',
    privateDetails: { hidden: 'Front zip pull replaced with metal keyring; scientific calculator inside' },
    questions: [{ q: 'What is attached to the broken front zipper pull?', a: 'Metal key ring' }]
  },
  {
    user: 'rafiqul.islam@example.com',
    category: 'bags',
    item_name: 'Red School Backpack found at Shibbari Park in Khulna',
    brand: 'Max', model: 'Junior Daypack', color: 'Red',
    description: 'Found a bright red nylon school backpack left on a concrete park bench near Shibbari Mor, Khulna. Contains drawing notebooks and a geometry box. Please file a claim to recover it.',
    div: 'Khulna', dist: 'Khulna', upa: 'Khulna Sadar',
    location: 'Shibbari Mor Central Park Bench',
    daysAgo: 5, time: '16:30', status: 'published',
    image: 'demo-13-backpack-red-school.jpg',
    privateDetails: { hidden: 'Blue metal geometry box with star sticker on top' },
    questions: [{ q: 'What color is the geometry box inside and what sticker is on it?', a: 'Blue box with star sticker' }]
  },
  {
    user: 'sadia.afrin@example.com',
    category: 'other',
    item_name: 'Black Medical Stethoscope & Navy Pouch found near Hospital Gate',
    brand: 'Littmann Style', model: 'Classic III', color: 'Black',
    description: 'Found a black medical stethoscope neatly coiled beside a small dark navy zip pouch on a waiting bench near the hospital road in Khulna Sadar. Likely belongs to a medical student or intern.',
    div: 'Khulna', dist: 'Khulna', upa: 'Khulna Sadar',
    location: 'Hospital Road Waiting Bench, Khulna Sadar',
    daysAgo: 7, time: '14:00', status: 'published',
    image: 'demo-44-stethoscope-medical-pouch.jpg',
    privateDetails: { hidden: 'Small light-blue rubber name tag sleeve without readable number on tubing' },
    questions: [{ q: 'What color tag sleeve is clipped onto the stethoscope tubing?', a: 'Light blue' }]
  },
  {
    user: 'sadia.afrin@example.com',
    category: 'keys',
    item_name: 'Set of House Keys with Blue Fabric Keychain in Barishal',
    brand: 'Yale / Generic', model: '4-Key Ring', color: 'Silver',
    description: 'Found a bunch of four metallic house keys attached to a blue woven fabric strap keychain outside a shopping complex along Sadar Road, Barishal.',
    div: 'Barishal', dist: 'Barishal', upa: 'Barishal Sadar',
    location: 'Sadar Road Shopping Complex Entrance',
    daysAgo: 6, time: '18:40', status: 'published',
    image: 'demo-25-keys-house-wooden.jpg',
    privateDetails: { hidden: 'One key has a green plastic head cover' },
    questions: [{ q: 'What color plastic head cover is on one of the four keys?', a: 'Green' }]
  },
  {
    user: 'rafiqul.islam@example.com',
    category: 'bags',
    item_name: 'Tan Leather Womens Tote Handbag found in Amberkhana',
    brand: 'Aarong', model: 'Everyday Tote', color: 'Brown',
    description: 'Found a neat tan leather womens tote bag left hanging on a chair at a family restaurant in Amberkhana, Sylhet. Safe with the restaurant counter and listed here for verified return.',
    div: 'Sylhet', dist: 'Sylhet', upa: 'Sylhet Sadar',
    location: 'Amberkhana Main Road Restaurant',
    daysAgo: 8, time: '21:10', status: 'published',
    image: 'demo-15-handbag-tan-tote.jpg',
    privateDetails: { hidden: 'Small floral coin pouch and wooden comb inside inner zip' },
    questions: [{ q: 'What two everyday items are inside the zippered inner pocket?', a: 'Floral coin pouch and wooden comb' }]
  },
  {
    user: 'farhana.demo@lostfinder.bd',
    category: 'documents',
    item_name: 'Navy Lanyard with Student ID Badge Holder at SUST Gate',
    brand: 'Campus', model: 'Vertical Pouch', color: 'Blue',
    description: 'Picked up a navy fabric neck lanyard with a clear vertical student badge holder near the SUST Main Gate walkway in Sylhet. Personal details are kept strictly private for verification.',
    div: 'Sylhet', dist: 'Sylhet', upa: 'Sylhet Sadar',
    location: 'SUST Main Gate Walkway',
    daysAgo: 14, time: '10:05', status: 'published',
    image: 'demo-32-lanyard-student-holder.jpg',
    privateDetails: { hidden: 'Small metal butterfly clasp pin attached to the lanyard strap' },
    questions: [{ q: 'What small pin is clipped onto the navy lanyard strap?', a: 'Metal butterfly pin' }]
  },
  {
    user: 'mahmudul.karim@example.com',
    category: 'electronics',
    item_name: 'Compact Black Power Bank & USB-C Cable at Modern Mor',
    brand: 'Anker', model: 'PowerCore 10000', color: 'Black',
    description: 'Found a compact matte black portable power bank with a short braided USB-C cable left on a bench near Modern Mor bus counter in Rangpur.',
    div: 'Rangpur', dist: 'Rangpur', upa: 'Rangpur Sadar',
    location: 'Modern Mor Highway Bus Counter',
    daysAgo: 9, time: '15:35', status: 'published',
    image: 'demo-23-powerbank-anker-black.jpg',
    privateDetails: { hidden: 'Small white dot painted near the USB-C port' },
    questions: [{ q: 'What tiny mark is near the charging port of the power bank?', a: 'White paint dot' }]
  },
  {
    user: 'tasnim.tabassum@example.com',
    category: 'keys',
    item_name: 'Apartment Keys with Vintage Brass Compass Charm in Dinajpur',
    brand: 'Generic', model: 'Brass Ring', color: 'Gold',
    description: 'Found a set of apartment keys featuring a small vintage brass compass charm on a tea-shop table near Lilir Mor, Dinajpur.',
    div: 'Rangpur', dist: 'Dinajpur', upa: 'Dinajpur Sadar',
    location: 'Lilir Mor Tea Stall & Book Market',
    daysAgo: 19, time: '17:15', status: 'published',
    image: 'demo-27-keys-brass-compass.jpg',
    privateDetails: { hidden: 'Three keys total — two brass Yale-style and one small padlock key' },
    questions: [{ q: 'How many keys are on the ring and what charm is attached?', a: 'Three keys with brass compass' }]
  },
  {
    user: 'tasnim.tabassum@example.com',
    category: 'wallets',
    item_name: 'Heather-Grey Canvas Wallet found near HSTU Gate',
    brand: 'Local Craft', model: 'Canvas Bi-Fold', color: 'Grey',
    description: 'Found a casual grey woven canvas wallet on a concrete bench outside Hajee Mohammad Danesh Science and Technology University (HSTU) gate in Dinajpur.',
    div: 'Rangpur', dist: 'Dinajpur', upa: 'Dinajpur Sadar',
    location: 'HSTU Main Gate Bench',
    daysAgo: 32, time: '12:40', status: 'closed',
    image: 'demo-42-wallet-grey-canvas.jpg',
    privateDetails: { hidden: 'Contains a bus ticket stub and small silver coin' },
    questions: [{ q: 'What paper stub is folded in the bill compartment?', a: 'Bus ticket stub' }]
  },
  {
    user: 'mahmudul.karim@example.com',
    category: 'electronics',
    item_name: 'Silver USB-C Laptop Charger found inside University Classroom',
    brand: 'HP / Universal', model: '65W USB-C', color: 'Silver',
    description: 'Found a white-and-silver USB-C laptop power adapter with neatly coiled cable left plugged near the back row of a lecture classroom close to BAU Gate, Mymensingh.',
    div: 'Mymensingh', dist: 'Mymensingh', upa: 'Mymensingh Sadar',
    location: 'BAU Gate Academic Building Classroom',
    daysAgo: 4, time: '13:50', status: 'published',
    image: 'demo-24-laptop-charger-silver.jpg',
    privateDetails: { hidden: 'Black velcro cable tie with green stripe wrapped on cord' },
    questions: [{ q: 'What color cable tie is wrapped around the charger cord?', a: 'Black with green stripe' }]
  },
  {
    user: 'mahmudul.karim@example.com',
    category: 'books',
    item_name: 'Academic Textbooks & Green Spiral Notebook at Ganginarpar',
    brand: 'Academic', model: 'Hardcover Set', color: 'Green',
    description: 'Found two hardcover textbooks stacked with a dark green spiral notebook and blue pen on a bench outside a bookshop at Ganginarpar, Mymensingh.',
    div: 'Mymensingh', dist: 'Mymensingh', upa: 'Mymensingh Sadar',
    location: 'Ganginarpar Book Market Bench',
    daysAgo: 11, time: '16:10', status: 'published',
    image: 'demo-33-books-hardcover-notebook.jpg',
    privateDetails: { hidden: 'Handwritten formula sheet folded inside the back cover of the green notebook' },
    questions: [{ q: 'What loose sheet is folded inside the back cover of the spiral notebook?', a: 'Handwritten formula sheet' }]
  }
];

module.exports = {
  DEMO_USERS,
  DEMO_LOST_REPORTS,
  DEMO_FOUND_REPORTS
};
