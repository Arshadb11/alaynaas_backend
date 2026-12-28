/**
 * Homepage sections (setting `home_sections`): every photo, headline, text and button below the hero,
 * edited in Admin > Storefront > Homepage. These defaults seed the setting once (jobs/dataFixes.js)
 * and are mirrored in the storefront (lib/homeSections.js) so the page renders before it is saved.
 */
module.exports = {
  collection: {
    active: true,
    kicker_en: 'The Collection', kicker_ar: 'المجموعة',
    title_en: 'Find the one that is yours.', title_ar: 'اعثر على العطر الذي يشبهك.',
    link_en: 'Shop all perfumes', link_ar: 'كل العطور',
  },
  bands: [
    {
      key: 'discovery', active: true, img: '/images/discovery-set.jpg', href: '/fragrance/discovery-set', product_slug: 'discovery-set',
      kicker_en: 'The Discovery Set', kicker_ar: 'مجموعة الاكتشاف',
      title_en: 'Four Perfumes. Your Choice.', title_ar: 'أربعة عطور. من اختيارك.',
      text_en: 'Choose any four of our perfumes in 10ml, in a white or black box. Enough time to live with each one before you choose a full bottle.',
      text_ar: 'اختر أي أربعة من عطورنا بحجم 10 مل، في علبة بيضاء أو سوداء. وقت كافٍ لتعيش مع كل عطر قبل أن تختار الزجاجة الكاملة.',
      cta_en: 'Build your set', cta_ar: 'كوّن مجموعتك',
    },
    {
      key: 'travel', active: true, img: '/images/travel-set.jpg', href: '/fragrance/travel-set', product_slug: 'travel-set',
      kicker_en: 'The Travel Set', kicker_ar: 'مجموعة السفر',
      title_en: 'Three For The Road.', title_ar: 'ثلاثة للطريق.',
      text_en: 'Three perfumes of your choice in 10ml. Small enough for your bag and your carry-on, and right for a top-up during the day.',
      text_ar: 'ثلاثة عطور من اختيارك بحجم 10 مل. صغيرة بما يكفي لحقيبتك وللسفر، ومناسبة لتجديد العطر خلال اليوم.',
      cta_en: 'Build your travel set', cta_ar: 'كوّن مجموعة السفر',
    },
    {
      key: 'atelier', active: true, img: '/images/finder.jpg', href: '/atelier', product_slug: '',
      kicker_en: 'The Atelier', kicker_ar: 'الأتيليه',
      title_en: 'Find Your Signature.', title_ar: 'اعثر على توقيعك.',
      text_en: 'Answer six quick questions about how you like to feel, and we pick five 2ml perfume samples for you. Complimentary.',
      text_ar: 'أجب عن ست أسئلة سريعة عن الإحساس الذي تحبه، ونختار لك خمس عينات عطر بحجم 2 مل، هدية منا.',
      cta_en: 'Play the Scent Game', cta_ar: 'العب لعبة العطور',
      badge_en: 'Free', badge_ar: 'مجانًا',
    },
  ],
  way: {
    active: true,
    kicker_en: 'The ALAYNAA’S Way', kicker_ar: 'أسلوب ALAYNAA’S',
    title_en: 'Made Here. Made For Here.', title_ar: 'صُنع هنا. ولأجل هنا.',
    items: [
      { img: '/images/uae.jpg', title_en: 'Made in the UAE', title_ar: 'صُنع في الإمارات', text_en: 'Blended here, for life here.', text_ar: 'يُركَّب هنا، لحياة هنا.' },
      { img: '/images/materials.jpg', title_en: 'Made for the heat', title_ar: 'مصنوع للحرارة', text_en: 'Rich bases of amber, oud and musk that last through a hot day.', text_ar: 'قواعد غنية من العنبر والعود والمسك تدوم طوال يوم حار.' },
      { img: '/images/question.jpg', title_en: 'Try before you choose', title_ar: 'جرّب قبل أن تختار', text_en: 'Free 2ml samples, and a 10ml size of every perfume.', text_ar: 'عينات 2 مل مجانية، وحجم 10 مل من كل عطر.' },
      { img: '/images/workbench.jpg', title_en: 'Delivered to your door', title_ar: 'يصلك إلى بابك', text_en: 'Across the UAE in 2 to 5 days. Pay cash on delivery.', text_ar: 'لكل الإمارات خلال 2 إلى 5 أيام. والدفع عند الاستلام.' },
    ],
  },
  reviews: { active: true, kicker_en: 'In Their Words', kicker_ar: 'بكلماتهم' },
  journal: { active: true, kicker_en: 'The Journal', kicker_ar: 'اليوميات', title_en: 'Wear It Better.', title_ar: 'ارتدِ عطرك بشكل أفضل.', link_en: 'All guides', link_ar: 'كل الأدلة' },
  signup: {
    active: true,
    title_en: 'Be The First To Know.', title_ar: 'كن أول من يعرف.',
    text_en: 'New perfumes, limited editions and the first Exclusive Creations. Our list hears first.',
    text_ar: 'عطور جديدة وإصدارات محدودة وأول الإبداعات الحصرية. قائمتنا تعرف أولًا.',
    cta_en: 'Sign up', cta_ar: 'اشترك',
  },
};
