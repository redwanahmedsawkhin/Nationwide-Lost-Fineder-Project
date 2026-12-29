'use strict';

/**
 * Verified Administrative Geography of Bangladesh
 * All 8 Divisions, all 64 Districts with verified headquarters coordinates,
 * plus representative verified Upazilas/Thanas and Local Areas.
 */
const DIVISIONS = [
  {
    name: 'Dhaka', name_bn: 'ঢাকা', latitude: 23.8103, longitude: 90.4125,
    districts: [
      { name: 'Dhaka', name_bn: 'ঢাকা', lat: 23.8103, lng: 90.4125, upazilas: [
        { name: 'Dhanmondi', name_bn: 'ধানমন্ডি', areas: ['Dhanmondi 27', 'Satmasjid Road', 'Jigatola', 'Science Lab'] },
        { name: 'Gulshan', name_bn: 'গুলশান', areas: ['Gulshan 1 Circle', 'Gulshan 2 Circle', 'Banani Road 11', 'Mohakhali'] },
        { name: 'Mirpur', name_bn: 'মিরপুর', areas: ['Mirpur 10 Roundabout', 'Mirpur 1', 'Pallabi', 'Kazipara'] },
        { name: 'Uttara', name_bn: 'উত্তরা', areas: ['Sector 3', 'Sector 7', 'House Building', 'Airport Station'] },
        { name: 'Motijheel', name_bn: 'মতিঝিল', areas: ['Shapla Chattar', 'Kamalapur Railway Station', 'Paltan', 'Fakirapool'] },
        { name: 'Shahbagh', name_bn: 'শাহবাগ', areas: ['TSC Dhaka University', 'Shahbagh Mor', 'DMCH Gate', 'New Market'] },
        { name: 'Savar', name_bn: 'সাভার', areas: ['Savar Bus Stand', 'Ashulia', 'Jahangirnagar Gate'] },
        { name: 'Mohammadpur', name_bn: 'মোহাম্মদপুর', areas: ['Town Hall', 'Asad Gate', 'Bosila'] }
      ]},
      { name: 'Faridpur', name_bn: 'ফরিদপুর', lat: 23.6070, lng: 89.8429, upazilas: [
        { name: 'Faridpur Sadar', name_bn: 'ফরিদপুর সদর', areas: ['Faridpur Bus Terminal', 'Goalchamot', 'New Market Faridpur', 'Chawk Bazar'] },
        { name: 'Bhanga', name_bn: 'ভাঙ্গা', areas: ['Bhanga Intersection', 'Bhanga Bus Stand'] },
        { name: 'Boalmari', name_bn: 'বোয়ালমারী', areas: ['Boalmari Bazar'] },
        { name: 'Nagarkanda', name_bn: 'নগরকান্দা', areas: ['Nagarkanda Bazar'] }
      ]},
      { name: 'Gazipur', name_bn: 'গাজীপুর', lat: 24.0023, lng: 90.4264, upazilas: [
        { name: 'Gazipur Sadar', name_bn: 'গাজীপুর সদর', areas: ['Joydebpur Railway Station', 'Chandana Chowrasta', 'Board Bazar'] },
        { name: 'Tongi', name_bn: 'টঙ্গী', areas: ['Tongi Station Road', 'College Gate', 'Cherag Ali'] },
        { name: 'Sreepur', name_bn: 'শ্রীপুর', areas: ['Mawna Chowrasta', 'Sreepur Bazar'] },
        { name: 'Kaliakair', name_bn: 'কালিয়াকৈর', areas: ['Chandra Mor', 'Kaliakair Bazar'] }
      ]},
      { name: 'Gopalganj', name_bn: 'গোপালগঞ্জ', lat: 23.0051, lng: 89.8266, upazilas: [
        { name: 'Gopalganj Sadar', name_bn: 'গোপালগঞ্জ সদর', areas: ['Launch Ghat', 'Police Line Mor'] },
        { name: 'Tungipara', name_bn: 'টুঙ্গিপাড়া', areas: ['Patgati Bazar'] },
        { name: 'Kashiani', name_bn: 'কাশিয়ানী', areas: ['Bhatiapara Mor'] }
      ]},
      { name: 'Kishoreganj', name_bn: 'কিশোরগঞ্জ', lat: 24.4449, lng: 90.7766, upazilas: [
        { name: 'Kishoreganj Sadar', name_bn: 'কিশোরগঞ্জ সদর', areas: ['Gurudayal College Area', 'Gaital Bus Stand'] },
        { name: 'Bhairab', name_bn: 'ভৈরব', areas: ['Bhairab Railway Junction', 'Bhairab Bazar'] },
        { name: 'Bajitpur', name_bn: 'বাজিতপুর', areas: ['Bajitpur Bazar'] }
      ]},
      { name: 'Madaripur', name_bn: 'মাদারীপুর', lat: 23.1641, lng: 90.1897, upazilas: [
        { name: 'Madaripur Sadar', name_bn: 'মাদারীপুর সদর', areas: ['Puran Bazar', 'Mostafapur Bus Stand'] },
        { name: 'Shibchar', name_bn: 'শিবচর', areas: ['Panchchar Mor', 'Shibchar Bazar'] }
      ]},
      { name: 'Manikganj', name_bn: 'মানিকগঞ্জ', lat: 23.8617, lng: 90.0003, upazilas: [
        { name: 'Manikganj Sadar', name_bn: 'মানিকগঞ্জ সদর', areas: ['Manikganj Bus Stand', 'Beutha'] },
        { name: 'Shivalaya', name_bn: 'শিবালয়', areas: ['Paturia Ferry Ghat', 'Aricha Ghat'] }
      ]},
      { name: 'Munshiganj', name_bn: 'মুন্সীগঞ্জ', lat: 23.5422, lng: 90.5305, upazilas: [
        { name: 'Munshiganj Sadar', name_bn: 'মুন্সীগঞ্জ সদর', areas: ['Muktarpur Bridge', 'Super Market'] },
        { name: 'Lohajang', name_bn: 'লৌহজং', areas: ['Mawa Ghat', 'Shimulia'] }
      ]},
      { name: 'Narayanganj', name_bn: 'নারায়ণগঞ্জ', lat: 23.6238, lng: 90.5000, upazilas: [
        { name: 'Narayanganj Sadar', name_bn: 'নারায়ণগঞ্জ সদর', areas: ['Chashara', 'Signboard', 'Narayanganj Launch Terminal'] },
        { name: 'Siddhirganj', name_bn: 'সিদ্ধিরগঞ্জ', areas: ['Chittagong Road', 'Sanarpar'] },
        { name: 'Sonargaon', name_bn: 'সোনারগাঁও', areas: ['Mograpara Chowrasta', 'Panam City'] }
      ]},
      { name: 'Narsingdi', name_bn: 'নরসিংদী', lat: 23.9229, lng: 90.7177, upazilas: [
        { name: 'Narsingdi Sadar', name_bn: 'নরসিংদী সদর', areas: ['Velanagar', 'Narsingdi Railway Station'] },
        { name: 'Madhabdi', name_bn: 'মাধবদী', areas: ['Madhabdi Bus Stand'] }
      ]},
      { name: 'Rajbari', name_bn: 'রাজবাড়ী', lat: 23.7574, lng: 89.6445, upazilas: [
        { name: 'Rajbari Sadar', name_bn: 'রাজবাড়ী সদর', areas: ['Rajbari Railway Station', 'Boro Bazar'] },
        { name: 'Goalanda', name_bn: 'গোয়ালন্দ', areas: ['Daulatdia Ferry Ghat'] }
      ]},
      { name: 'Shariatpur', name_bn: 'শরীয়তপুর', lat: 23.2423, lng: 90.4348, upazilas: [
        { name: 'Shariatpur Sadar', name_bn: 'শরীয়তপুর সদর', areas: ['Palong Bazar', 'Chourangi Mor'] },
        { name: 'Zajira', name_bn: 'জাজিরা', areas: ['Zajira Padma Toll Plaza'] }
      ]},
      { name: 'Tangail', name_bn: 'টাঙ্গাইল', lat: 24.2513, lng: 89.9167, upazilas: [
        { name: 'Tangail Sadar', name_bn: 'টাঙ্গাইল সদর', areas: ['Nirala Mor', 'New Bus Terminal', 'Santosh MBSTU'] },
        { name: 'Mirzapur', name_bn: 'মির্জাপুর', areas: ['Mirzapur Bus Stand', 'Kumudini Hospital Area'] },
        { name: 'Kalihati', name_bn: 'কালিহাতী', areas: ['Elenga Bus Stand'] }
      ]}
    ]
  },
  {
    name: 'Chattogram', name_bn: 'চট্টগ্রাম', latitude: 22.3569, longitude: 91.7832,
    districts: [
      { name: 'Chattogram', name_bn: 'চট্টগ্রাম', lat: 22.3569, lng: 91.7832, upazilas: [
        { name: 'Kotwali', name_bn: 'কোতোয়ালী', areas: ['New Market Chattogram', 'Anderkilla', 'Chattogram Railway Station'] },
        { name: 'Panchlaish', name_bn: 'পাঁচলাইশ', areas: ['GEC Circle', '2 No Gate', 'Chawk Bazar', 'CMCH Area'] },
        { name: 'Double Mooring', name_bn: 'ডবলমুরিং', areas: ['Agrabad Commercial Area', 'Dewanhat'] },
        { name: 'Hathazari', name_bn: 'হাটহাজারী', areas: ['Chittagong University Gate 1', 'Hathazari Bus Stand'] },
        { name: 'Patenga', name_bn: 'পতেঙ্গা', areas: ['Patenga Sea Beach', 'Shah Amanat Airport Area'] }
      ]},
      { name: 'Bandarban', name_bn: 'বান্দরবান', lat: 22.1953, lng: 92.2184, upazilas: [
        { name: 'Bandarban Sadar', name_bn: 'বান্দরবান সদর', areas: ['Bandarban Bus Station', 'Nilachal Road'] },
        { name: 'Thanchi', name_bn: 'থানচি', areas: ['Thanchi Bazar'] }
      ]},
      { name: 'Brahmanbaria', name_bn: 'ব্রাহ্মণবাড়িয়া', lat: 23.9571, lng: 91.1119, upazilas: [
        { name: 'Brahmanbaria Sadar', name_bn: 'ব্রাহ্মণবাড়িয়া সদর', areas: ['Brahmanbaria Railway Station', 'T.A. Road'] },
        { name: 'Ashuganj', name_bn: 'আশুগঞ্জ', areas: ['Ashuganj Golchattar'] },
        { name: 'Akhaura', name_bn: 'আখাউড়া', areas: ['Akhaura Junction'] }
      ]},
      { name: 'Chandpur', name_bn: 'চাঁদপুর', lat: 23.2333, lng: 90.6713, upazilas: [
        { name: 'Chandpur Sadar', name_bn: 'চাঁদপুর সদর', areas: ['Chandpur Launch Ghat', 'Kalibari Mor'] },
        { name: 'Hajiganj', name_bn: 'হাজীগঞ্জ', areas: ['Hajiganj Bazar'] }
      ]},
      { name: 'Comilla', name_bn: 'কুমিল্লা', lat: 23.4607, lng: 91.1809, upazilas: [
        { name: 'Comilla Adarsha Sadar', name_bn: 'কুমিল্লা আদর্শ সদর', areas: ['Kandirpar', 'Shashongacha Bus Terminal', 'Comilla Railway Station'] },
        { name: 'Daudkandi', name_bn: 'দাউদকান্দি', areas: ['Gouripur Bus Stand'] },
        { name: 'Laksam', name_bn: 'লাকসাম', areas: ['Laksam Junction'] }
      ]},
      { name: "Cox's Bazar", name_bn: 'কক্সবাজার', lat: 21.4272, lng: 92.0058, upazilas: [
        { name: "Cox's Bazar Sadar", name_bn: 'কক্সবাজার সদর', areas: ['Kolatoli Mor', 'Sugandha Beach', 'Laboni Point', 'Dolphin Mor'] },
        { name: 'Chakaria', name_bn: 'চকরিয়া', areas: ['Chakaria Bus Terminal'] },
        { name: 'Teknaf', name_bn: 'টেকনাফ', areas: ['Teknaf Bus Stand'] }
      ]},
      { name: 'Feni', name_bn: 'ফেনী', lat: 23.0159, lng: 91.3976, upazilas: [
        { name: 'Feni Sadar', name_bn: 'ফেনী সদর', areas: ['Mohipal Bus Stand', 'Trunk Road', 'Feni Railway Station'] },
        { name: 'Daganbhuiyan', name_bn: 'দাগনভূঞা', areas: ['Daganbhuiyan Bazar'] }
      ]},
      { name: 'Khagrachari', name_bn: 'খাগড়াছড়ি', lat: 23.1193, lng: 91.9847, upazilas: [
        { name: 'Khagrachari Sadar', name_bn: 'খাগড়াছড়ি সদর', areas: ['Shapla Chattar', 'Khagrachari Bus Terminal'] },
        { name: 'Dighinala', name_bn: 'দীঘিনালা', areas: ['Dighinala Bazar'] }
      ]},
      { name: 'Lakshmipur', name_bn: 'লক্ষ্মীপুর', lat: 22.9447, lng: 90.8282, upazilas: [
        { name: 'Lakshmipur Sadar', name_bn: 'লক্ষ্মীপুর সদর', areas: ['Jhumur Cinema Hall Mor', 'Chawk Bazar'] },
        { name: 'Raipur', name_bn: 'রায়পুর', areas: ['Raipur Bus Stand'] }
      ]},
      { name: 'Noakhali', name_bn: 'নোয়াখালী', lat: 22.8696, lng: 91.0994, upazilas: [
        { name: 'Noakhali Sadar', name_bn: 'নোয়াখালী সদর', areas: ['Maijdee Court', 'Sonapur Bus Terminal', 'NSTU Gate'] },
        { name: 'Begumganj', name_bn: 'বেগমগঞ্জ', areas: ['Chowmuhani Bazar'] }
      ]},
      { name: 'Rangamati', name_bn: 'রাঙ্গামাটি', lat: 22.7324, lng: 92.2985, upazilas: [
        { name: 'Rangamati Sadar', name_bn: 'রাঙ্গামাটি সদর', areas: ['Reserve Bazar', 'Banarupa', 'Hanging Bridge Area'] },
        { name: 'Baghaichhari', name_bn: 'বাঘাইছড়ি', areas: ['Sajek Valley Entry'] }
      ]}
    ]
  },
  {
    name: 'Rajshahi', name_bn: 'রাজশাহী', latitude: 24.3745, longitude: 88.6042,
    districts: [
      { name: 'Rajshahi', name_bn: 'রাজশাহী', lat: 24.3745, lng: 88.6042, upazilas: [
        { name: 'Boalia', name_bn: 'বোয়ালিয়া', areas: ['Shaheb Bazar Zero Point', 'Rajshahi Railway Station', 'New Market'] },
        { name: 'Motihar', name_bn: 'মতিহার', areas: ['Rajshahi University Main Gate', 'Binodpur Bazar', 'RUET Gate'] },
        { name: 'Paba', name_bn: 'পবা', areas: ['Nowhata', 'Airport Road'] }
      ]},
      { name: 'Bogura', name_bn: 'বগুড়া', lat: 24.8465, lng: 89.3773, upazilas: [
        { name: 'Bogura Sadar', name_bn: 'বগুড়া সদর', areas: ['Satmatha', 'Charmatha Bus Terminal', 'Banani Mor'] },
        { name: 'Sherpur', name_bn: 'শেরপুর', areas: ['Sherpur Bus Stand'] }
      ]},
      { name: 'Chapainawabganj', name_bn: 'চাঁপাইনবাবগঞ্জ', lat: 24.5965, lng: 88.2775, upazilas: [
        { name: 'Chapainawabganj Sadar', name_bn: 'চাঁপাইনবাবগঞ্জ সদর', areas: ['Bishwa Road Mor', 'Baragharia'] },
        { name: 'Shibganj', name_bn: 'শিবগঞ্জ', areas: ['Kansat Bazar'] }
      ]},
      { name: 'Joypurhat', name_bn: 'জয়পুরহাট', lat: 25.0968, lng: 89.0227, upazilas: [
        { name: 'Joypurhat Sadar', name_bn: 'জয়পুরহাট সদর', areas: ['Panchur Mor', 'Joypurhat Railway Station'] }
      ]},
      { name: 'Naogaon', name_bn: 'নওগাঁ', lat: 24.7936, lng: 88.9318, upazilas: [
        { name: 'Naogaon Sadar', name_bn: 'নওগাঁ সদর', areas: ['Baludanga Bus Terminal', 'Muktir Mor'] }
      ]},
      { name: 'Natore', name_bn: 'নাটোর', lat: 24.4206, lng: 89.0003, upazilas: [
        { name: 'Natore Sadar', name_bn: 'নাটোর সদর', areas: ['Madrasa Mor', 'Natore Railway Station'] },
        { name: 'Baraigram', name_bn: 'বড়াইগ্রাম', areas: ['Bonpara Bypass'] }
      ]},
      { name: 'Pabna', name_bn: 'পাবনা', lat: 24.0064, lng: 89.2372, upazilas: [
        { name: 'Pabna Sadar', name_bn: 'পাবনা সদর', areas: ['Traffic Mor', 'Central Bus Terminal'] },
        { name: 'Ishwardi', name_bn: 'ঈশ্বরদী', areas: ['Ishwardi Railway Junction'] }
      ]},
      { name: 'Sirajganj', name_bn: 'সিরাজগঞ্জ', lat: 24.4534, lng: 89.7007, upazilas: [
        { name: 'Sirajganj Sadar', name_bn: 'সিরাজগঞ্জ সদর', areas: ['Bazar Station', 'Kadda Mor'] },
        { name: 'Ullahpara', name_bn: 'উল্লাপাড়া', areas: ['Hatikumrul Golchattar'] }
      ]}
    ]
  },
  {
    name: 'Khulna', name_bn: 'খুলনা', latitude: 22.8456, longitude: 89.5403,
    districts: [
      { name: 'Khulna', name_bn: 'খুলনা', lat: 22.8456, lng: 89.5403, upazilas: [
        { name: 'Khulna Sadar', name_bn: 'খুলনা সদর', areas: ['Shibbari Mor', 'Dakbangla', 'Khulna Railway Station'] },
        { name: 'Sonadanga', name_bn: 'সোনাডাঙ্গা', areas: ['Sonadanga Bus Terminal', 'Gollamari'] },
        { name: 'Khalishpur', name_bn: 'খালিশপুর', areas: ['New Market Khalishpur', 'KUET Gate'] }
      ]},
      { name: 'Bagerhat', name_bn: 'বাগেরহাট', lat: 22.6516, lng: 89.7859, upazilas: [
        { name: 'Bagerhat Sadar', name_bn: 'বাগেরহাট সদর', areas: ['Shat Gambuj Mosque Area', 'Bagerhat Bus Stand'] },
        { name: 'Mongla', name_bn: 'মোংলা', areas: ['Mongla Port Area'] }
      ]},
      { name: 'Chuadanga', name_bn: 'চুয়াডাঙ্গা', lat: 23.6402, lng: 88.8418, upazilas: [
        { name: 'Chuadanga Sadar', name_bn: 'চুয়াডাঙ্গা সদর', areas: ['Boro Bazar', 'Chuadanga Railway Station'] }
      ]},
      { name: 'Jashore', name_bn: 'যশোর', lat: 23.1664, lng: 89.2081, upazilas: [
        { name: 'Jashore Sadar', name_bn: 'যশোর সদর', areas: ['Doratana', 'Monihar Bus Stand', 'Jashore Airport Road'] },
        { name: 'Sharsha', name_bn: 'শার্শা', areas: ['Benapole Land Port'] }
      ]},
      { name: 'Jhenaidah', name_bn: 'ঝিনাইদহ', lat: 23.5448, lng: 89.1539, upazilas: [
        { name: 'Jhenaidah Sadar', name_bn: 'ঝিনাইদহ সদর', areas: ['Arappur Bus Stand', 'Payra Chattar'] }
      ]},
      { name: 'Kushtia', name_bn: 'কুষ্টিয়া', lat: 23.9013, lng: 89.1205, upazilas: [
        { name: 'Kushtia Sadar', name_bn: 'কুষ্টিয়া সদর', areas: ['Mojompur Gate', 'Islamic University Gate'] },
        { name: 'Bheramara', name_bn: 'ভেড়ামারা', areas: ['Bheramara Railway Station'] }
      ]},
      { name: 'Magura', name_bn: 'মাগুরা', lat: 23.4873, lng: 89.4199, upazilas: [
        { name: 'Magura Sadar', name_bn: 'মাগুরা সদর', areas: ['Vaina Mor', 'Chourangi Mor'] }
      ]},
      { name: 'Meherpur', name_bn: 'মেহেরপুর', lat: 23.7622, lng: 88.6318, upazilas: [
        { name: 'Meherpur Sadar', name_bn: 'মেহেরপুর সদর', areas: ['College Mor', 'Boro Bazar'] }
      ]},
      { name: 'Narail', name_bn: 'নড়াইল', lat: 23.1725, lng: 89.5127, upazilas: [
        { name: 'Narail Sadar', name_bn: 'নড়াইল সদর', areas: ['Rupganj Bazar', 'Chourasta'] }
      ]},
      { name: 'Satkhira', name_bn: 'সাতক্ষীরা', lat: 22.7185, lng: 89.0705, upazilas: [
        { name: 'Satkhira Sadar', name_bn: 'সাতক্ষীরা সদর', areas: ['New Market Satkhira', 'Central Bus Terminal'] }
      ]}
    ]
  },
  {
    name: 'Barishal', name_bn: 'বরিশাল', latitude: 22.7010, longitude: 90.3535,
    districts: [
      { name: 'Barishal', name_bn: 'বরিশাল', lat: 22.7010, lng: 90.3535, upazilas: [
        { name: 'Barishal Sadar', name_bn: 'বরিশাল সদর', areas: ['Nathullabad Bus Terminal', 'Barishal Launch Ghat', 'Sadar Road', 'Rupataly'] },
        { name: 'Bakerganj', name_bn: 'বাকেরগঞ্জ', areas: ['Bakerganj Bus Stand'] }
      ]},
      { name: 'Barguna', name_bn: 'বরগুনা', lat: 22.1592, lng: 90.1256, upazilas: [
        { name: 'Barguna Sadar', name_bn: 'বরগুনা সদর', areas: ['Barguna Launch Ghat', 'Town Hall'] }
      ]},
      { name: 'Bhola', name_bn: 'ভোলা', lat: 22.6859, lng: 90.6482, upazilas: [
        { name: 'Bhola Sadar', name_bn: 'ভোলা সদর', areas: ['Ilisha Ferry Ghat', 'Bangla School Mor'] }
      ]},
      { name: 'Jhalokati', name_bn: 'ঝালকাঠি', lat: 22.6406, lng: 90.1987, upazilas: [
        { name: 'Jhalokati Sadar', name_bn: 'ঝালকাঠি সদর', areas: ['Launch Ghat', 'College Mor'] }
      ]},
      { name: 'Patuakhali', name_bn: 'পটুয়াখালী', lat: 22.3596, lng: 90.3299, upazilas: [
        { name: 'Patuakhali Sadar', name_bn: 'পটুয়াখালী সদর', areas: ['Chowrasta', 'Patuakhali Launch Ghat'] },
        { name: 'Kalapara', name_bn: 'কলাপাড়া', areas: ['Kuakata Sea Beach'] }
      ]},
      { name: 'Pirojpur', name_bn: 'পিরোজপুর', lat: 22.5841, lng: 89.9720, upazilas: [
        { name: 'Pirojpur Sadar', name_bn: 'পিরোজপুর সদর', areas: ['Hularhat Launch Ghat', 'Pirojpur Bus Stand'] }
      ]}
    ]
  },
  {
    name: 'Sylhet', name_bn: 'সিলেট', latitude: 24.8949, longitude: 91.8687,
    districts: [
      { name: 'Sylhet', name_bn: 'সিলেট', lat: 24.8949, lng: 91.8687, upazilas: [
        { name: 'Sylhet Sadar', name_bn: 'সিলেট সদর', areas: ['Zindabazar', 'Amberkhana', 'Bandarbazar', 'SUST Main Gate', 'Kadamtali Bus Terminal'] },
        { name: 'Dakshin Surma', name_bn: 'দক্ষিণ সুরমা', areas: ['Sylhet Railway Station', 'Humayun Rashid Chattar'] },
        { name: 'Gowainghat', name_bn: 'গোয়াইনঘাট', areas: ['Jaflong Zero Point', 'Ratargul'] }
      ]},
      { name: 'Habiganj', name_bn: 'হবিগঞ্জ', lat: 24.3749, lng: 91.4155, upazilas: [
        { name: 'Habiganj Sadar', name_bn: 'হবিগঞ্জ সদর', areas: ['Shayestaganj Bypass', 'Town Hall Road'] }
      ]},
      { name: 'Moulvibazar', name_bn: 'মৌলভীবাজার', lat: 24.4829, lng: 91.7774, upazilas: [
        { name: 'Moulvibazar Sadar', name_bn: 'মৌলভীবাজার সদর', areas: ['Chowmuhona', 'Court Road'] },
        { name: 'Sreemangal', name_bn: 'শ্রীমঙ্গল', areas: ['Sreemangal Railway Station', 'Cha Konna Chattar'] }
      ]},
      { name: 'Sunamganj', name_bn: 'সুনামগঞ্জ', lat: 25.0658, lng: 91.3950, upazilas: [
        { name: 'Sunamganj Sadar', name_bn: 'সুনামগঞ্জ সদর', areas: ['Traffic Point', 'Abdur Zahur Bridge'] }
      ]}
    ]
  },
  {
    name: 'Rangpur', name_bn: 'রংপুর', latitude: 25.7439, longitude: 89.2752,
    districts: [
      { name: 'Rangpur', name_bn: 'রংপুর', lat: 25.7439, lng: 89.2752, upazilas: [
        { name: 'Rangpur Sadar', name_bn: 'রংপুর সদর', areas: ['Jahaj Company Mor', 'Modern Mor', 'Central Bus Terminal', 'Begum Rokeya University Gate'] },
        { name: 'Pirganj', name_bn: 'পীরগঞ্জ', areas: ['Pirganj Bus Stand'] }
      ]},
      { name: 'Dinajpur', name_bn: 'দিনাজপুর', lat: 25.6217, lng: 88.6355, upazilas: [
        { name: 'Dinajpur Sadar', name_bn: 'দিনাজপুর সদর', areas: ['Dinajpur Railway Station', 'Lilir Mor', 'HSTU Gate'] },
        { name: 'Parbatipur', name_bn: 'পার্বতীপুর', areas: ['Parbatipur Junction'] }
      ]},
      { name: 'Gaibandha', name_bn: 'গাইবান্ধা', lat: 25.3288, lng: 89.5281, upazilas: [
        { name: 'Gaibandha Sadar', name_bn: 'গাইবান্ধা সদর', areas: ['DB Road', 'Gaibandha Bus Terminal'] },
        { name: 'Gobindaganj', name_bn: 'গোবিন্দগঞ্জ', areas: ['Gobindaganj Bus Stand'] }
      ]},
      { name: 'Kurigram', name_bn: 'কুড়িগ্রাম', lat: 25.8054, lng: 89.6362, upazilas: [
        { name: 'Kurigram Sadar', name_bn: 'কুড়িগ্রাম সদর', areas: ['Shapla Chattar', 'Dharla Bridge'] }
      ]},
      { name: 'Lalmonirhat', name_bn: 'লালমনিরহাট', lat: 25.9923, lng: 89.2847, upazilas: [
        { name: 'Lalmonirhat Sadar', name_bn: 'লালমনিরহাট সদর', areas: ['Mission Mor', 'Lalmonirhat Railway Station'] }
      ]},
      { name: 'Nilphamari', name_bn: 'নীলফামারী', lat: 25.9318, lng: 88.8560, upazilas: [
        { name: 'Nilphamari Sadar', name_bn: 'নীলফামারী সদর', areas: ['Chourangi Mor'] },
        { name: 'Saidpur', name_bn: 'সৈয়দপুর', areas: ['Saidpur Airport Road', 'Saidpur Railway Station'] }
      ]},
      { name: 'Panchagarh', name_bn: 'পঞ্চগড়', lat: 26.3411, lng: 88.5542, upazilas: [
        { name: 'Panchagarh Sadar', name_bn: 'পঞ্চগড় সদর', areas: ['Chourangi Mor', 'Panchagarh Railway Station'] },
        { name: 'Tetulia', name_bn: 'তেঁতুলিয়া', areas: ['Banglabandha Zero Point'] }
      ]},
      { name: 'Thakurgaon', name_bn: 'ঠাকুরগাঁও', lat: 26.0337, lng: 88.4617, upazilas: [
        { name: 'Thakurgaon Sadar', name_bn: 'ঠাকুরগাঁও সদর', areas: ['Chourasta', 'Thakurgaon Bus Stand'] }
      ]}
    ]
  },
  {
    name: 'Mymensingh', name_bn: 'ময়মনসিংহ', latitude: 24.7471, longitude: 90.4203,
    districts: [
      { name: 'Mymensingh', name_bn: 'ময়মনসিংহ', lat: 24.7471, lng: 90.4203, upazilas: [
        { name: 'Mymensingh Sadar', name_bn: 'ময়মনসিংহ সদর', areas: ['Town Hall Mor', 'Ganginarpar', 'Mymensingh Railway Station', 'BAU Gate', 'Maskanda Bus Terminal'] },
        { name: 'Trishal', name_bn: 'ত্রিশাল', areas: ['Trishal Bus Stand', 'JKKNIU Gate'] },
        { name: 'Bhaluka', name_bn: 'ভালুকা', areas: ['Bhaluka Bus Stand'] }
      ]},
      { name: 'Jamalpur', name_bn: 'জামালপুর', lat: 24.9375, lng: 89.9378, upazilas: [
        { name: 'Jamalpur Sadar', name_bn: 'জামালপুর সদর', areas: ['Dayamoyee Mor', 'Jamalpur Railway Station'] }
      ]},
      { name: 'Netrokona', name_bn: 'নেত্রকোণা', lat: 24.8709, lng: 90.7279, upazilas: [
        { name: 'Netrokona Sadar', name_bn: 'নেত্রকোণা সদর', areas: ['Boro Bazar', 'Muktarpara'] }
      ]},
      { name: 'Sherpur', name_bn: 'শেরপুর', lat: 25.0205, lng: 90.0153, upazilas: [
        { name: 'Sherpur Sadar', name_bn: 'শেরপুর সদর', areas: ['New Market Sherpur', 'Khosalpur'] }
      ]}
    ]
  }
];

module.exports = { DIVISIONS };
