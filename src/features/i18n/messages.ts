import type { ContentLanguage } from "@/server/db/schema";

/** Texts of the onboarding, the brand pages, the brand menu, the calendar and AutoPilot. The rest of the app is in English. */

export const UI_LANGUAGES = ["uz", "ru", "en"] as const satisfies readonly ContentLanguage[];
/** Each language in its own words, the same everywhere. */
export const LANGUAGE_LABELS: Record<ContentLanguage, string> = { uz: "O'zbekcha", ru: "Русский", en: "English" };
/** How the creator profile stores its language. */
export const PROFILE_LANGUAGES: Record<ContentLanguage, string> = { uz: "Uzbek", ru: "Russian", en: "English" };
export const languageCode = (profileLanguage: string | undefined): ContentLanguage => UI_LANGUAGES.find((code) => PROFILE_LANGUAGES[code] === profileLanguage) ?? "uz";

export const GOALS = ["reach", "engagement", "leads", "sales", "community"] as const;

/** The first supported language a browser asks for. */
export function languageFromHeader(header: string | null): ContentLanguage {
  const wanted = (header ?? "").split(",").map((part) => {
    const [tag, ...parameters] = part.trim().toLowerCase().split(";");
    const quality = Number(parameters.find((item) => item.trim().startsWith("q="))?.trim().slice(2) ?? 1);
    return { code: tag.split("-")[0], quality: Number.isFinite(quality) ? quality : 0 };
  }).filter(({ quality }) => quality > 0).sort((a, b) => b.quality - a.quality);
  for (const { code } of wanted) {
    const found = UI_LANGUAGES.find((item) => item === code);
    if (found) return found;
  }
  return "en";
}

const en = {
  common: {
    save: "Save", saving: "Saving…", cancel: "Cancel", optional: "optional", language: "Interface language", or: "or write your own",
    failed: "Something went wrong. Nothing was changed. Try again.", review: "Check the marked fields.", slowDown: "Too many changes in a short time. Wait a few minutes and try again.",
  },
  onboarding: {
    title: "Getting started", step: "Step {n} of {total}", next: "Continue", skip: "Skip", back: "Back", finish: "Finish", finishNow: "Finish now, fill in the rest later", start: "Get started",
    saved: "Your answers are saved after every step. You can leave and continue later.",
    outOfOrder: "Answer the earlier steps first.",
    welcome: { title: "Welcome to Studio", text: "Your workspace for Instagram content: from the first idea to a finished text.", points: ["Ideas made for your niche and audience", "Captions, carousels and Reel scripts in Uzbek, Russian and English", "A separate voice, audience and library for every brand or client"], time: "A few short questions, about two minutes." },
    userType: { title: "Who are you?", text: "This helps us show you the right start." },
    language: { title: "What language do you mainly create in?", text: "You can still choose another language for any content." },
    niche: { title: "What is your Instagram about?", text: "Choose a topic or write your own." },
    audience: { title: "Who do you create for?", text: "Age, interests, needs: whatever you know about them.", placeholder: "For example: women aged 25–35 who want quick, healthy meals" },
    tone: { title: "How should your content sound?", text: "AI will write in this tone." },
    goals: { title: "What should your content achieve?", text: "Choose one or more." },
  },
  userTypes: { creator: ["Creator", "I run my own page"], smm: ["SMM specialist", "I run pages for clients"], agency: ["Agency", "A team with several clients"], business: ["Small business", "I promote my product or service"] },
  niches: { fashion: "Fashion", beauty: "Beauty", food: "Food", fitness: "Health and fitness", education: "Education", business: "Business", tech: "Technology", travel: "Travel", home: "Home and interior", family: "Family and children", arts: "Art and entertainment", services: "Local services" },
  tones: { friendly: "Friendly", expert: "Expert", inspiring: "Inspiring", funny: "Humorous", formal: "Formal", bold: "Bold" },
  goals: { reach: "Reach", engagement: "Engagement", leads: "Leads", sales: "Sales", community: "Community" },
  brands: {
    title: "Brands and clients", intro: "Each brand has its own audience, voice and content. AI writes for the selected brand.", add: "Add a brand", addFirst: "Add your first brand",
    none: "No brand", noneHint: "Your own content", current: "Working on", menu: "Choose a brand", manage: "Manage brands", switching: "Switching…",
    emptyTitle: "No brands yet", emptyText: "Add a client or a brand to keep its ideas, drafts and stories apart.",
    clientsTitle: "Add your first client", clientsText: "Give every client its own voice, audience and library. What you make is kept with the selected client.",
    selected: "Selected", select: "Work on this brand", view: "View", edit: "Edit", archive: "Archive", restore: "Restore",
    archiveConfirm: "Archive this brand? Its content is kept, and you can restore the brand later.",
    archived: "Archived", archivedText: "Archived brands keep their content. Restore one to work on it again.",
    archivedNotice: "This brand is archived. Restore it to work on it again.",
    newTitle: "New brand", editTitle: "Edit brand", content: "Content of this brand", ideas: "Ideas", drafts: "Drafts", series: "Story series", generations: "AI generations", notSet: "Not filled in", belongs: "Brand",
    notReady: "Brands are not ready on this server yet.", notFound: "This brand was not found.", limit: "Your plan allows {n} active brands. Archive one first.",
    gone: "This brand is no longer available. Choose another one.",
    otherTab: "You chose another brand in another tab. The forms here still belong to: {name}.", startOver: "Start over with: {name}",
  },
  calendar: {
    title: "Content calendar", intro: "Plan what to post and when.", add: "Plan a post", previous: "Previous month", next: "Next month", today: "This month",
    all: "All brands", current: "Only: {name}", empty: "Nothing is planned for this month.", addOn: "Plan a post for {day}", more: "{n} more",
    attention: "Needs your attention", notReady: "The calendar is not ready on this server yet.",
    status: { planned: "Planned", overdue: "Time has passed", scheduled: "Will be posted", posting: "Being posted", posted: "Posted", done: "Done", failed: "Not posted", unknown: "Result unknown", canceled: "Canceled" },
    zone: "Time zone", zoneHint: "Planned posts keep their moment; only the time shown changes.", zoneWrong: "Choose a time zone from the list.",
    auto: "Automatic posting", autoOn: "On. Videos you approved are posted to Instagram at their time.", autoOff: "Off. Nothing is posted by itself.", turnOn: "Turn on", turnOff: "Turn off",
    autoOffWarning: "Automatic posting is off, so approved videos will not be posted. Turn it on below or post them yourself.",
    newTitle: "Plan a post", editTitle: "Planned post", name: "Title", nameError: "Write a title of up to 140 characters.", when: "Date and time", whenError: "Choose an existing date and time.", zoneNote: "Time zone: {zone}",
    draft: "Draft", noDraft: "No draft", openDraft: "Open the draft", video: "Video", noVideo: "No video", openVideo: "Open the video", note: "Note", noteError: "Use up to 1,000 characters.",
    approve: "Post this video to @{name} automatically at this time", approveText: "It becomes a public Reel with exactly this text, usually within 10 minutes after the time. If you change the video or its text, the permission ends.",
    noCaption: "This video has no text yet.", aiLabel: "Tell viewers that AI was used", repeat: "I know that this video was posted or planned before, and want to post it again",
    byHand: "Post it yourself at this time, then mark it as done. Videos can be posted automatically once Instagram is connected.", pickVideo: "Choose a video to post it automatically.", automationHint: "To post videos automatically, first turn on automatic posting in the calendar.", notSupported: "Instagram does not accept this video as it is. Check its format and text.",
    save: "Save", remove: "Delete", removeConfirm: "Delete this planned post? The draft, the video and anything already on Instagram stay.", markDone: "I posted it", undoDone: "Not posted yet", cancelPost: "Cancel posting", tooLate: "It is too late to cancel.", view: "View on Instagram", back: "Content calendar", plan: "Add to calendar",
    errors: {
      notFound: "This planned post was not found.", locked: "This post is being posted or is finished, so it cannot be changed.", draftMissing: "This draft is not available for this brand. Choose another one.", videoMissing: "This video is no longer available. Choose another one.",
      past: "Choose a time in the future to post automatically.", needsVideo: "Only a video can be posted automatically. Choose one.", notReady: "Posting to Instagram is not set up on this server yet.", changed: "The video or its text changed. Check it and approve it again.",
      repeat: "This video with this text was already posted or planned. Confirm below if you want to post it again.", automationOff: "Turn on automatic posting in the calendar first.", ownerOnly: "Only the workspace owner can do this.", reconnect: "The Instagram connection no longer works. Connect the account again.", unsupported: "Instagram does not accept this video as it is. Check its format and text.",
    },
    reasons: {
      reconnect: "The Instagram connection did not work at that time. Connect the account again.", changed: "The video or its text was changed after you approved it. Check it and approve it again.", video: "The video was deleted before it was posted.", quota: "The Instagram account reached its limit of posts for 24 hours.",
      automation: "Automatic posting was off at that time.", missed: "The server could not post it in time, so the moment has passed. Choose a new time.", archived: "The brand was archived before the time came.", repeat: "The same video with the same text was already posted.",
      unavailable: "Instagram did not answer or could not process the video in time. Nothing was posted.", rejected: "Instagram did not accept this video or its text.", other: "The video could not be posted.", unknown: "Instagram did not confirm the result, so the video may already be public. Check your profile.", canceled: "You canceled it before it was posted.",
    },
  },
  autopilot: {
    title: "AutoPilot", intro: "Runs your Instagram channel by itself: chooses topics, writes scripts, makes the clips and voice-over, and posts the finished Reels by the calendar.",
    notReady: "AutoPilot is not ready on this server yet.", on: "On", off: "Off", open: "Plan and statistics", setUp: "AutoPilot settings", turnOn: "Turn on AutoPilot", turnOff: "Turn off AutoPilot", save: "Save changes",
    offHint: "Turning it off stops new work and posting at once. Clips already ordered are still finished.", ownerOnly: "Only the workspace owner can change AutoPilot.",
    consent: "I allow AutoPilot to make videos and post them publicly to @{name} without my review. Every video uses credits or paid AI services.", consentNeeded: "Confirm the permission below to turn AutoPilot on.", noAccount: "Connect an Instagram account below first.",
    brand: "Make videos for", ownContent: "My own channel (creator profile)", direction: "What the channel is about", directionHint: "Topics to cover or avoid, what to offer. The profile or brand is used as well.", directionError: "Use up to 1,000 characters.",
    language: "Language of the videos", style: "Visual style", voice: "Narrator", days: "Posting days", daysError: "Choose at least one day.", time: "Posting time", timeError: "Choose a time.", zoneNote: "Time zone: {zone}. Change it in the calendar.",
    aiNote: "Posts are labelled as made with AI. Stories behind the videos are removed 14 days after posting; the videos stay in your library.",
    blockers: {
      server: "AutoPilot is not fully set up on this server yet: text, video, voice-over, Reel assembly and Instagram posting must all work.", instagram: "Connect an Instagram account in Settings.", account: "The Instagram account changed. Turn AutoPilot on again to allow the new one.",
      owner: "The person who turned AutoPilot on is no longer an owner. An owner has to turn it on again.", brand: "The brand was archived. Choose another one.", direction: "Write what the channel is about, or fill in the niche of the profile or brand.",
    },
    waiting: "AutoPilot is on, but it cannot work right now:", plan: "Plan", planEmpty: "No videos are planned yet. Topics appear here within about 10 minutes after AutoPilot is turned on.", planEmptyOff: "Turn on AutoPilot in Settings to plan videos.",
    why: "Why this topic", story: "Open the story", entry: "Open in the calendar", skip: "Skip", skipConfirm: "Skip this video? Work already paid for is not refunded.", skipLate: "This video is finished or was skipped already. Reload the page.",
    status: { planned: "Topic chosen", making: "Being made", scheduled: "Ready to post", yours: "Changed by you", failed: "Could not be made" },
    problems: {
      credits: "Waiting for credits.", budget: "Waiting: the AI spending limit is reached.", daily_limit: "Waiting: today's AI limit is reached.", busy: "Waiting: the service is busy.", server: "Waiting: a service is not set up.", provider: "The AI service did not answer. It will be tried again.", storage: "Waiting: the storage is full. Delete videos or stories you no longer need.", other: "Something went wrong. It will be tried again.",
      script: "The script could not be written.", clip: "A clip could not be made.", voice: "A voice-over could not be made.", reel: "The Reel could not be assembled.", deleted: "The story or video was deleted.", timed_out: "It could not be finished in time.", no_time: "No posting time was free.", stopped: "AutoPilot stopped by itself because three videos in a row could not be made. Check the reasons below before turning it on again.",
    },
    stats: "Results on Instagram", statsHint: "AutoPilot compares these numbers when it chooses topics. They can be up to two days late.", statsEmpty: "No numbers yet. They are read once a day while AutoPilot is on.", statsLimited: "Only likes and comments are available. Views and reach need an extra permission from Instagram.",
    post: "Post title", date: "Posted on", views: "Views", reach: "Reach", likes: "Likes", comments: "Comments", saved: "Saves", shares: "Shares", untitled: "Without text", best: "Best result",
    calendarNote: "AutoPilot is on and posts its own videos. Turn it off in Settings.", entryNote: "AutoPilot made this post and will publish it. If you save changes here, it becomes yours and AutoPilot no longer looks after it.",
  },
  fields: {
    name: "Name", description: "Description", descriptionHint: "What it offers and what makes it different", instagramUsername: "Instagram username", niche: "Niche or category", targetAudience: "Target audience",
    targetAudienceHint: "Who they are and what they need", languages: "Content languages", mainLanguage: "Main language", mainLanguageHint: "Chosen first when you create content", tone: "Tone of voice", personality: "Brand personality", personalityHint: "For example: a caring friend who knows a lot about skin",
    guidelines: "Communication rules", guidelinesHint: "Words to use or avoid, how to address people, emoji", goals: "Content goals",
  },
  errors: {
    name: "Write a name of up to 80 characters.", description: "Use up to 1,000 characters.", instagramUsername: "Use only Latin letters, numbers, dots and underscores, up to 30 characters.", niche: "Choose or write a niche of up to 120 characters.",
    targetAudience: "Use up to 1,000 characters.", languages: "Choose at least one language.", tone: "Use up to 80 characters.", personality: "Use up to 1,000 characters.", guidelines: "Use up to 2,000 characters.", goals: "Choose from the list.",
    userType: "Choose one of the options.", language: "Choose a language.",
  },
};

export type Messages = typeof en;

const uz: Messages = {
  common: {
    save: "Saqlash", saving: "Saqlanmoqda…", cancel: "Bekor qilish", optional: "ixtiyoriy", language: "Interfeys tili", or: "yoki o'zingiz yozing",
    failed: "Xatolik yuz berdi. Hech narsa o'zgarmadi. Qayta urinib ko'ring.", review: "Belgilangan maydonlarni tekshiring.", slowDown: "Qisqa vaqtda juda ko'p o'zgarish bo'ldi. Bir necha daqiqa kutib, qayta urinib ko'ring.",
  },
  onboarding: {
    title: "Ishni boshlash", step: "{n}-qadam, jami {total} ta", next: "Davom etish", skip: "O'tkazib yuborish", back: "Orqaga", finish: "Yakunlash", finishNow: "Hozir yakunlash, qolganini keyin to'ldirish", start: "Boshlash",
    saved: "Javoblaringiz har qadamdan keyin saqlanadi. Chiqib ketib, keyin davom ettirishingiz mumkin.",
    outOfOrder: "Avval oldingi savollarga javob bering.",
    welcome: { title: "Studio'ga xush kelibsiz", text: "Instagram kontenti uchun ish joyingiz: birinchi g'oyadan tayyor matngacha.", points: ["Sohangiz va auditoriyangizga mos g'oyalar", "O'zbek, rus va ingliz tillarida post matni, karusel va Reels ssenariysi", "Har bir brend yoki mijoz uchun alohida ohang, auditoriya va kutubxona"], time: "Bir nechta qisqa savol, taxminan ikki daqiqa." },
    userType: { title: "Siz kimsiz?", text: "Bu sizga mos boshlanishni ko'rsatishga yordam beradi." },
    language: { title: "Kontentni asosan qaysi tilda yaratasiz?", text: "Har bir kontent uchun boshqa tilni ham tanlashingiz mumkin." },
    niche: { title: "Instagram sahifangiz nima haqida?", text: "Mavzuni tanlang yoki o'zingiz yozing." },
    audience: { title: "Kimlar uchun kontent yaratasiz?", text: "Yoshi, qiziqishlari, ehtiyojlari: ular haqida bilganingizni yozing.", placeholder: "Masalan: tez va foydali taom tayyorlamoqchi bo'lgan 25–35 yoshli ayollar" },
    tone: { title: "Kontentingiz qanday ohangda bo'lsin?", text: "AI shu ohangda yozadi." },
    goals: { title: "Kontentingiz nimaga xizmat qilsin?", text: "Bir yoki bir nechtasini tanlang." },
  },
  userTypes: { creator: ["Bloger", "O'z sahifamni yuritaman"], smm: ["SMM mutaxassisi", "Mijozlar sahifasini yuritaman"], agency: ["Agentlik", "Bir nechta mijozli jamoa"], business: ["Kichik biznes", "Mahsulot yoki xizmatimni tanitaman"] },
  niches: { fashion: "Moda", beauty: "Go'zallik", food: "Taomlar", fitness: "Salomatlik va fitnes", education: "Ta'lim", business: "Biznes", tech: "Texnologiya", travel: "Sayohat", home: "Uy va interyer", family: "Oila va bolalar", arts: "San'at va ko'ngilochar", services: "Mahalliy xizmatlar" },
  tones: { friendly: "Do'stona", expert: "Ekspert", inspiring: "Ilhomlantiruvchi", funny: "Hazilkash", formal: "Rasmiy", bold: "Dadil" },
  goals: { reach: "Qamrov", engagement: "Faollik", leads: "Murojaatlar", sales: "Sotuv", community: "Hamjamiyat" },
  brands: {
    title: "Brendlar va mijozlar", intro: "Har bir brendning o'z auditoriyasi, ohangi va kontenti bor. AI tanlangan brend uchun yozadi.", add: "Brend qo'shish", addFirst: "Birinchi brendni qo'shish",
    none: "Brendsiz", noneHint: "O'z kontentingiz", current: "Hozirgi brend", menu: "Brendni tanlang", manage: "Brendlarni boshqarish", switching: "Almashtirilmoqda…",
    emptyTitle: "Hali brend yo'q", emptyText: "Mijoz yoki brend qo'shing, shunda uning g'oya, qoralama va hikoyalari alohida turadi.",
    clientsTitle: "Birinchi mijozingizni qo'shing", clientsText: "Har bir mijozga o'z ohangi, auditoriyasi va kutubxonasini bering. Yaratganlaringiz tanlangan mijozda saqlanadi.",
    selected: "Tanlangan", select: "Shu brendda ishlash", view: "Ko'rish", edit: "Tahrirlash", archive: "Arxivlash", restore: "Tiklash",
    archiveConfirm: "Bu brend arxivlansinmi? Kontenti saqlanadi, brendni keyin tiklashingiz mumkin.",
    archived: "Arxivlangan", archivedText: "Arxivlangan brendlarning kontenti saqlanadi. Yana ishlash uchun tiklang.",
    archivedNotice: "Bu brend arxivlangan. Yana ishlash uchun uni tiklang.",
    newTitle: "Yangi brend", editTitle: "Brendni tahrirlash", content: "Bu brendning kontenti", ideas: "G'oyalar", drafts: "Qoralamalar", series: "Hikoya seriallari", generations: "AI yaratganlari", notSet: "To'ldirilmagan", belongs: "Brend",
    notReady: "Brendlar bu serverda hali tayyor emas.", notFound: "Bu brend topilmadi.", limit: "Tarifingizda {n} ta faol brend bo'lishi mumkin. Avval bittasini arxivlang.",
    gone: "Bu brend endi mavjud emas. Boshqasini tanlang.",
    otherTab: "Boshqa oynada boshqa brendni tanladingiz. Bu yerdagi formalar hali ham shunga tegishli: {name}.", startOver: "Yangidan boshlash: {name}",
  },
  calendar: {
    title: "Kontent kalendari", intro: "Nimani qachon joylashni rejalashtiring.", add: "Post rejalashtirish", previous: "Oldingi oy", next: "Keyingi oy", today: "Shu oy",
    all: "Barcha brendlar", current: "Faqat: {name}", empty: "Bu oyga hali hech narsa rejalashtirilmagan.", addOn: "{day} kuniga post rejalashtirish", more: "yana {n} ta",
    attention: "E'tiboringiz kerak", notReady: "Kalendar bu serverda hali tayyor emas.",
    status: { planned: "Rejada", overdue: "Vaqti o'tdi", scheduled: "Joylanadi", posting: "Joylanmoqda", posted: "Joylandi", done: "Bajarildi", failed: "Joylanmadi", unknown: "Natija noma'lum", canceled: "Bekor qilindi" },
    zone: "Vaqt mintaqasi", zoneHint: "Rejalashtirilgan payt o'zgarmaydi, faqat ko'rsatiladigan soat o'zgaradi.", zoneWrong: "Vaqt mintaqasini ro'yxatdan tanlang.",
    auto: "Avtomatik joylash", autoOn: "Yoqilgan. Siz ruxsat bergan videolar vaqti kelganda Instagram'ga joylanadi.", autoOff: "O'chirilgan. Hech narsa o'z-o'zidan joylanmaydi.", turnOn: "Yoqish", turnOff: "O'chirish",
    autoOffWarning: "Avtomatik joylash o'chirilgan, shuning uchun ruxsat berilgan videolar joylanmaydi. Uni pastda yoqing yoki videolarni o'zingiz joylang.",
    newTitle: "Post rejalashtirish", editTitle: "Rejadagi post", name: "Nomi", nameError: "140 belgigacha nom yozing.", when: "Sana va vaqt", whenError: "To'g'ri sana va vaqtni tanlang.", zoneNote: "Vaqt mintaqasi: {zone}",
    draft: "Qoralama", noDraft: "Qoralamasiz", openDraft: "Qoralamani ochish", video: "Video fayl", noVideo: "Videosiz", openVideo: "Videoni ochish", note: "Izoh", noteError: "1000 belgigacha yozing.",
    approve: "Shu vaqtda bu video @{name} sahifasiga avtomatik joylansin", approveText: "Video aynan shu matn bilan ommaviy Reels bo'lib chiqadi, odatda belgilangan vaqtdan keyin 10 daqiqa ichida. Video yoki matnni o'zgartirsangiz, ruxsat bekor bo'ladi.",
    noCaption: "Bu videoda hali matn yo'q.", aiLabel: "AI ishlatilganini tomoshabinlarga bildirish", repeat: "Bu video avval joylangan yoki rejalashtirilganini bilaman va yana joylamoqchiman",
    byHand: "Shu vaqtda o'zingiz joylang va bajarildi deb belgilang. Instagram ulangach, videolarni avtomatik joylash mumkin bo'ladi.", pickVideo: "Avtomatik joylash uchun video tanlang.", automationHint: "Videolarni avtomatik joylash uchun avval kalendarda avtomatik joylashni yoqing.", notSupported: "Instagram bu videoni hozirgi holida qabul qilmaydi. Formati va matnini tekshiring.",
    save: "Saqlash", remove: "O'chirib tashlash", removeConfirm: "Rejadagi bu post o'chirilsinmi? Qoralama, video va Instagram'ga chiqqan post joyida qoladi.", markDone: "Joyladim", undoDone: "Hali joylanmagan", cancelPost: "Joylashni bekor qilish", tooLate: "Endi bekor qilib bo'lmaydi.", view: "Instagram'da ko'rish", back: "Kontent kalendari", plan: "Kalendarga qo'shish",
    errors: {
      notFound: "Rejadagi bu post topilmadi.", locked: "Bu post joylanmoqda yoki yakunlangan, uni o'zgartirib bo'lmaydi.", draftMissing: "Bu qoralama shu brend uchun mavjud emas. Boshqasini tanlang.", videoMissing: "Bu video endi mavjud emas. Boshqasini tanlang.",
      past: "Avtomatik joylash uchun kelgusi vaqtni tanlang.", needsVideo: "Faqat video avtomatik joylanadi. Videoni tanlang.", notReady: "Instagram'ga joylash bu serverda hali sozlanmagan.", changed: "Video yoki uning matni o'zgardi. Tekshirib, qayta ruxsat bering.",
      repeat: "Bu video shu matn bilan avval joylangan yoki rejalashtirilgan. Yana joylamoqchi bo'lsangiz, pastda tasdiqlang.", automationOff: "Avval kalendarda avtomatik joylashni yoqing.", ownerOnly: "Buni faqat ish joyi egasi qila oladi.", reconnect: "Instagram ulanishi ishlamayapti. Akkauntni qayta ulang.", unsupported: "Instagram bu videoni hozirgi holida qabul qilmaydi. Formati va matnini tekshiring.",
    },
    reasons: {
      reconnect: "O'sha paytda Instagram ulanishi ishlamadi. Akkauntni qayta ulang.", changed: "Ruxsat berganingizdan keyin video yoki matn o'zgargan. Tekshirib, qayta ruxsat bering.", video: "Video joylanishidan oldin o'chirilgan.", quota: "Instagram akkaunti 24 soatlik post chegarasiga yetgan.",
      automation: "O'sha paytda avtomatik joylash o'chirilgan edi.", missed: "Server o'z vaqtida joylay olmadi va payt o'tib ketdi. Yangi vaqt tanlang.", archived: "Vaqti kelguncha brend arxivlangan.", repeat: "Aynan shu video shu matn bilan avval joylangan.",
      unavailable: "Instagram javob bermadi yoki videoni vaqtida qayta ishlay olmadi. Hech narsa joylanmadi.", rejected: "Instagram bu video yoki matnni qabul qilmadi.", other: "Videoni joylab bo'lmadi.", unknown: "Instagram natijani tasdiqlamadi, video allaqachon chiqqan bo'lishi mumkin. Sahifangizni tekshiring.", canceled: "Joylanishidan oldin bekor qildingiz.",
    },
  },
  autopilot: {
    title: "Avtopilot", intro: "Instagram kanalingizni o'zi yuritadi: mavzu tanlaydi, ssenariy yozadi, video va ovoz yaratadi, tayyor Reels'ni kalendar bo'yicha joylaydi.",
    notReady: "Avtopilot bu serverda hali tayyor emas.", on: "Yoqilgan", off: "O'chirilgan", open: "Reja va statistika", setUp: "Avtopilot sozlamalari", turnOn: "Avtopilotni yoqish", turnOff: "Avtopilotni o'chirish", save: "O'zgarishlarni saqlash",
    offHint: "O'chirilsa, yangi ish va joylash darhol to'xtaydi. Buyurtma berib bo'lingan kliplar oxiriga yetkaziladi.", ownerOnly: "Avtopilotni faqat ish maydoni egasi o'zgartira oladi.",
    consent: "Avtopilot videolarni mening tekshiruvimsiz yaratishiga va @{name} sahifasiga ochiq joylashiga ruxsat beraman. Har bir video kredit yoki pullik AI xizmatlarini sarflaydi.", consentNeeded: "Avtopilotni yoqish uchun pastdagi ruxsatni tasdiqlang.", noAccount: "Avval pastda Instagram sahifasini ulang.",
    brand: "Videolar kim uchun", ownContent: "O'z kanalim (kreator profili)", direction: "Kanal nima haqida", directionHint: "Qaysi mavzular bo'lsin yoki bo'lmasin, nimani taklif qilasiz. Profil yoki brend ma'lumoti ham hisobga olinadi.", directionError: "1000 belgigacha yozing.",
    language: "Videolar tili", style: "Tasvir uslubi", voice: "Diktor", days: "Joylash kunlari", daysError: "Kamida bitta kunni tanlang.", time: "Joylash vaqti", timeError: "Vaqtni tanlang.", zoneNote: "Vaqt mintaqasi: {zone}. Uni kalendarda o'zgartirasiz.",
    aiNote: "Postlarda AI ishlatilgani belgilanadi. Videolar ortidagi hikoyalar joylangandan 14 kun keyin o'chiriladi, videolar kutubxonada qoladi.",
    blockers: {
      server: "Avtopilot bu serverda hali to'liq sozlanmagan: matn, video, ovoz, Reels yig'ish va Instagram'ga joylash — hammasi ishlashi kerak.", instagram: "Sozlamalarda Instagram sahifasini ulang.", account: "Instagram sahifasi almashgan. Yangisiga ruxsat berish uchun avtopilotni qayta yoqing.",
      owner: "Avtopilotni yoqqan odam endi ish maydoni egasi emas. Uni egasi qayta yoqishi kerak.", brand: "Brend arxivlangan. Boshqasini tanlang.", direction: "Kanal nima haqida ekanini yozing yoki profil yoxud brendning sohasini to'ldiring.",
    },
    waiting: "Avtopilot yoqilgan, lekin hozir ishlay olmayapti:", plan: "Reja", planEmpty: "Hali video rejalashtirilmagan. Avtopilot yoqilgach, mavzular taxminan 10 daqiqada shu yerda chiqadi.", planEmptyOff: "Videolarni rejalashtirish uchun Sozlamalarda avtopilotni yoqing.",
    why: "Nega shu mavzu", story: "Hikoyani ochish", entry: "Kalendarda ochish", skip: "O'tkazib yuborish", skipConfirm: "Bu video o'tkazib yuborilsinmi? Sarflab bo'lingan mablag' qaytarilmaydi.", skipLate: "Bu video tayyor bo'lgan yoki allaqachon o'tkazib yuborilgan. Sahifani yangilang.",
    status: { planned: "Mavzu tanlandi", making: "Yaratilmoqda", scheduled: "Joylashga tayyor", yours: "Siz o'zgartirgansiz", failed: "Yaratib bo'lmadi" },
    problems: {
      credits: "Kredit kutilmoqda.", budget: "Kutilmoqda: AI xarajat chegarasiga yetildi.", daily_limit: "Kutilmoqda: bugungi AI chegarasiga yetildi.", busy: "Kutilmoqda: xizmat band.", server: "Kutilmoqda: xizmatlardan biri sozlanmagan.", provider: "AI xizmati javob bermadi. Qayta urinib ko'riladi.", storage: "Kutilmoqda: xotira to'lgan. Keraksiz video yoki hikoyalarni o'chiring.", other: "Xatolik yuz berdi. Qayta urinib ko'riladi.",
      script: "Ssenariy yozib bo'lmadi.", clip: "Klip yaratib bo'lmadi.", voice: "Ovoz yaratib bo'lmadi.", reel: "Reels'ni yig'ib bo'lmadi.", deleted: "Hikoya yoki video o'chirilgan.", timed_out: "O'z vaqtida tayyorlab bo'lmadi.", no_time: "Bo'sh joylash vaqti topilmadi.", stopped: "Ketma-ket uchta video yaratilmagani uchun avtopilot o'zi to'xtadi. Qayta yoqishdan oldin pastdagi sabablarni ko'ring.",
    },
    stats: "Instagram natijalari", statsHint: "Avtopilot mavzu tanlashda shu raqamlarni solishtiradi. Ular ikki kungacha kechikishi mumkin.", statsEmpty: "Hali raqamlar yo'q. Avtopilot yoqilganda ular kuniga bir marta o'qiladi.", statsLimited: "Faqat layk va izohlar ko'rinadi. Ko'rishlar va qamrov uchun Instagram'dan qo'shimcha ruxsat kerak.",
    post: "Post nomi", date: "Joylangan sana", views: "Ko'rishlar", reach: "Qamrov", likes: "Layklar", comments: "Izohlar", saved: "Saqlashlar", shares: "Ulashishlar", untitled: "Matnsiz", best: "Eng yaxshi natija",
    calendarNote: "Avtopilot yoqilgan va o'z videolarini joylaydi. Uni Sozlamalarda o'chirasiz.", entryNote: "Bu postni avtopilot tayyorlagan va o'zi joylaydi. Shu yerda o'zgartirib saqlasangiz, post sizniki bo'ladi va avtopilot unga boshqa aralashmaydi.",
  },
  fields: {
    name: "Nomi", description: "Tavsif", descriptionHint: "Nima taklif qiladi va nimasi bilan ajralib turadi", instagramUsername: "Instagram foydalanuvchi nomi", niche: "Soha yoki toifa", targetAudience: "Maqsadli auditoriya",
    targetAudienceHint: "Ular kim va nimaga muhtoj", languages: "Kontent tillari", mainLanguage: "Asosiy til", mainLanguageHint: "Kontent yaratishda birinchi bo'lib tanlanadi", tone: "Muloqot ohangi", personality: "Brend xarakteri", personalityHint: "Masalan: teri parvarishini yaxshi biladigan g'amxo'r do'st",
    guidelines: "Muloqot qoidalari", guidelinesHint: "Ishlatiladigan yoki ishlatilmaydigan so'zlar, murojaat shakli, emoji", goals: "Kontent maqsadlari",
  },
  errors: {
    name: "80 belgigacha nom yozing.", description: "1000 belgidan oshirmang.", instagramUsername: "Faqat lotin harflari, raqam, nuqta va pastki chiziq, 30 belgigacha.", niche: "Sohani tanlang yoki 120 belgigacha yozing.",
    targetAudience: "1000 belgidan oshirmang.", languages: "Kamida bitta tilni tanlang.", tone: "80 belgidan oshirmang.", personality: "1000 belgidan oshirmang.", guidelines: "2000 belgidan oshirmang.", goals: "Ro'yxatdan tanlang.",
    userType: "Variantlardan birini tanlang.", language: "Tilni tanlang.",
  },
};

const ru: Messages = {
  common: {
    save: "Сохранить", saving: "Сохраняем…", cancel: "Отмена", optional: "необязательно", language: "Язык интерфейса", or: "или напишите свой вариант",
    failed: "Что-то пошло не так. Ничего не изменилось. Попробуйте ещё раз.", review: "Проверьте отмеченные поля.", slowDown: "Слишком много изменений за короткое время. Подождите несколько минут и попробуйте снова.",
  },
  onboarding: {
    title: "Начало работы", step: "Шаг {n} из {total}", next: "Продолжить", skip: "Пропустить", back: "Назад", finish: "Завершить", finishNow: "Завершить сейчас, остальное заполнить позже", start: "Начать",
    saved: "Ответы сохраняются после каждого шага. Можно выйти и продолжить позже.",
    outOfOrder: "Сначала ответьте на предыдущие вопросы.",
    welcome: { title: "Добро пожаловать в Studio", text: "Рабочее место для контента в Instagram: от первой идеи до готового текста.", points: ["Идеи для вашей ниши и аудитории", "Подписи, карусели и сценарии Reels на узбекском, русском и английском", "Отдельный стиль, аудитория и библиотека для каждого бренда или клиента"], time: "Несколько коротких вопросов, около двух минут." },
    userType: { title: "Кто вы?", text: "Так мы покажем подходящее начало." },
    language: { title: "На каком языке вы в основном создаёте контент?", text: "Для любого контента можно выбрать и другой язык." },
    niche: { title: "О чём ваш Instagram?", text: "Выберите тему или напишите свою." },
    audience: { title: "Для кого вы создаёте контент?", text: "Возраст, интересы, потребности: всё, что вы о них знаете.", placeholder: "Например: женщины 25–35 лет, которым нужны быстрые и полезные блюда" },
    tone: { title: "Как должен звучать ваш контент?", text: "ИИ будет писать в этом тоне." },
    goals: { title: "Чего должен достигать ваш контент?", text: "Выберите один или несколько вариантов." },
  },
  userTypes: { creator: ["Блогер", "Веду свою страницу"], smm: ["SMM-специалист", "Веду страницы клиентов"], agency: ["Агентство", "Команда с несколькими клиентами"], business: ["Малый бизнес", "Продвигаю свой товар или услугу"] },
  niches: { fashion: "Мода", beauty: "Красота", food: "Еда", fitness: "Здоровье и фитнес", education: "Образование", business: "Бизнес", tech: "Технологии", travel: "Путешествия", home: "Дом и интерьер", family: "Семья и дети", arts: "Искусство и развлечения", services: "Местные услуги" },
  tones: { friendly: "Дружелюбный", expert: "Экспертный", inspiring: "Вдохновляющий", funny: "С юмором", formal: "Официальный", bold: "Смелый" },
  goals: { reach: "Охват", engagement: "Вовлечённость", leads: "Заявки", sales: "Продажи", community: "Сообщество" },
  brands: {
    title: "Бренды и клиенты", intro: "У каждого бренда своя аудитория, стиль и контент. ИИ пишет для выбранного бренда.", add: "Добавить бренд", addFirst: "Добавить первый бренд",
    none: "Без бренда", noneHint: "Ваш собственный контент", current: "Текущий бренд", menu: "Выберите бренд", manage: "Управление брендами", switching: "Переключаем…",
    emptyTitle: "Брендов пока нет", emptyText: "Добавьте клиента или бренд, чтобы его идеи, черновики и истории хранились отдельно.",
    clientsTitle: "Добавьте первого клиента", clientsText: "Задайте каждому клиенту свой стиль, аудиторию и библиотеку. Всё созданное сохраняется у выбранного клиента.",
    selected: "Выбран", select: "Работать с этим брендом", view: "Открыть", edit: "Изменить", archive: "В архив", restore: "Восстановить",
    archiveConfirm: "Отправить бренд в архив? Его контент сохранится, а бренд можно будет восстановить.",
    archived: "В архиве", archivedText: "Контент брендов в архиве сохраняется. Чтобы снова работать с брендом, восстановите его.",
    archivedNotice: "Этот бренд в архиве. Чтобы снова работать с ним, восстановите его.",
    newTitle: "Новый бренд", editTitle: "Изменить бренд", content: "Контент этого бренда", ideas: "Идеи", drafts: "Черновики", series: "Серии историй", generations: "Генерации ИИ", notSet: "Не заполнено", belongs: "Бренд",
    notReady: "Бренды на этом сервере пока не готовы.", notFound: "Бренд не найден.", limit: "В вашем тарифе активных брендов может быть не больше {n}. Сначала отправьте один в архив.",
    gone: "Этот бренд больше недоступен. Выберите другой.",
    otherTab: "В другой вкладке вы выбрали другой бренд. Формы здесь по-прежнему относятся к: {name}.", startOver: "Начать заново: {name}",
  },
  calendar: {
    title: "Контент-календарь", intro: "Планируйте, что и когда публиковать.", add: "Запланировать пост", previous: "Предыдущий месяц", next: "Следующий месяц", today: "Этот месяц",
    all: "Все бренды", current: "Только: {name}", empty: "На этот месяц ничего не запланировано.", addOn: "Запланировать пост на {day}", more: "ещё {n}",
    attention: "Требует внимания", notReady: "Календарь на этом сервере ещё не готов.",
    status: { planned: "В плане", overdue: "Время прошло", scheduled: "Будет опубликовано", posting: "Публикуется", posted: "Опубликовано", done: "Готово", failed: "Не опубликовано", unknown: "Результат неизвестен", canceled: "Отменено" },
    zone: "Часовой пояс", zoneHint: "Запланированный момент не меняется, меняется только показанное время.", zoneWrong: "Выберите часовой пояс из списка.",
    auto: "Автопубликация", autoOn: "Включена. Одобренные вами видео публикуются в Instagram в своё время.", autoOff: "Выключена. Само ничего не публикуется.", turnOn: "Включить", turnOff: "Выключить",
    autoOffWarning: "Автопубликация выключена, поэтому одобренные видео не будут опубликованы. Включите её ниже или опубликуйте видео сами.",
    newTitle: "Запланировать пост", editTitle: "Запланированный пост", name: "Название", nameError: "Напишите название до 140 символов.", when: "Дата и время", whenError: "Выберите существующие дату и время.", zoneNote: "Часовой пояс: {zone}",
    draft: "Черновик", noDraft: "Без черновика", openDraft: "Открыть черновик", video: "Видео", noVideo: "Без видео", openVideo: "Открыть видео", note: "Заметка", noteError: "Не больше 1000 символов.",
    approve: "Автоматически опубликовать это видео в @{name} в это время", approveText: "Оно станет публичным Reels ровно с этим текстом, обычно в течение 10 минут после указанного времени. Если изменить видео или текст, разрешение отменяется.",
    noCaption: "У этого видео ещё нет текста.", aiLabel: "Сообщить зрителям, что использовался ИИ", repeat: "Я знаю, что это видео уже публиковалось или запланировано, и хочу опубликовать его снова",
    byHand: "Опубликуйте сами в это время и отметьте как готовое. Когда Instagram будет подключён, видео можно будет публиковать автоматически.", pickVideo: "Чтобы публиковать автоматически, выберите видео.", automationHint: "Чтобы публиковать видео автоматически, сначала включите автопубликацию в календаре.", notSupported: "Instagram не принимает это видео в таком виде. Проверьте формат и текст.",
    save: "Сохранить", remove: "Удалить", removeConfirm: "Удалить этот запланированный пост? Черновик, видео и всё, что уже в Instagram, останется.", markDone: "Я опубликовал(а)", undoDone: "Ещё не опубликовано", cancelPost: "Отменить публикацию", tooLate: "Отменить уже нельзя.", view: "Смотреть в Instagram", back: "Контент-календарь", plan: "Добавить в календарь",
    errors: {
      notFound: "Этот запланированный пост не найден.", locked: "Пост публикуется или уже завершён, изменить его нельзя.", draftMissing: "Этот черновик недоступен для этого бренда. Выберите другой.", videoMissing: "Это видео больше недоступно. Выберите другое.",
      past: "Для автопубликации выберите время в будущем.", needsVideo: "Автоматически публикуется только видео. Выберите его.", notReady: "Публикация в Instagram на этом сервере ещё не настроена.", changed: "Видео или его текст изменились. Проверьте и одобрите снова.",
      repeat: "Это видео с этим текстом уже опубликовано или запланировано. Подтвердите ниже, если хотите опубликовать его снова.", automationOff: "Сначала включите автопубликацию в календаре.", ownerOnly: "Это может сделать только владелец рабочего пространства.", reconnect: "Подключение к Instagram не работает. Подключите аккаунт снова.", unsupported: "Instagram не принимает это видео в таком виде. Проверьте формат и текст.",
    },
    reasons: {
      reconnect: "В тот момент подключение к Instagram не работало. Подключите аккаунт снова.", changed: "После вашего одобрения видео или текст изменились. Проверьте и одобрите снова.", video: "Видео удалили до публикации.", quota: "Аккаунт Instagram достиг лимита публикаций за 24 часа.",
      automation: "В тот момент автопубликация была выключена.", missed: "Сервер не смог опубликовать вовремя, и момент прошёл. Выберите новое время.", archived: "Бренд отправили в архив до наступления времени.", repeat: "Это же видео с тем же текстом уже опубликовано.",
      unavailable: "Instagram не ответил или не успел обработать видео. Ничего не опубликовано.", rejected: "Instagram не принял это видео или текст.", other: "Видео не удалось опубликовать.", unknown: "Instagram не подтвердил результат, видео может быть уже опубликовано. Проверьте профиль.", canceled: "Вы отменили до публикации.",
    },
  },
  autopilot: {
    title: "Автопилот", intro: "Сам ведёт ваш канал в Instagram: выбирает темы, пишет сценарии, создаёт видео и озвучку и публикует готовые Reels по календарю.",
    notReady: "Автопилот на этом сервере ещё не готов.", on: "Включён", off: "Выключен", open: "План и статистика", setUp: "Настройки автопилота", turnOn: "Включить автопилот", turnOff: "Выключить автопилот", save: "Сохранить изменения",
    offHint: "После выключения новая работа и публикации сразу прекращаются. Уже заказанные клипы будут доделаны.", ownerOnly: "Менять автопилот может только владелец рабочего пространства.",
    consent: "Разрешаю автопилоту создавать видео и публиковать их в открытом доступе в @{name} без моей проверки. Каждое видео расходует кредиты или платные услуги ИИ.", consentNeeded: "Чтобы включить автопилот, подтвердите разрешение ниже.", noAccount: "Сначала подключите аккаунт Instagram ниже.",
    brand: "Для кого видео", ownContent: "Мой канал (профиль автора)", direction: "О чём канал", directionHint: "Какие темы брать или избегать, что предлагать. Данные профиля или бренда тоже учитываются.", directionError: "Не более 1000 символов.",
    language: "Язык видео", style: "Визуальный стиль", voice: "Диктор", days: "Дни публикаций", daysError: "Выберите хотя бы один день.", time: "Время публикации", timeError: "Выберите время.", zoneNote: "Часовой пояс: {zone}. Он меняется в календаре.",
    aiNote: "Публикации помечаются как созданные с помощью ИИ. Истории, из которых сделаны видео, удаляются через 14 дней после публикации; видео остаются в библиотеке.",
    blockers: {
      server: "Автопилот на этом сервере настроен не полностью: должны работать текст, видео, озвучка, сборка Reels и публикация в Instagram.", instagram: "Подключите аккаунт Instagram в настройках.", account: "Аккаунт Instagram сменился. Включите автопилот снова, чтобы разрешить новый.",
      owner: "Тот, кто включил автопилот, больше не владелец. Владелец должен включить его снова.", brand: "Бренд в архиве. Выберите другой.", direction: "Напишите, о чём канал, или заполните нишу в профиле или бренде.",
    },
    waiting: "Автопилот включён, но сейчас не может работать:", plan: "План", planEmpty: "Видео пока не запланированы. Темы появятся здесь примерно через 10 минут после включения.", planEmptyOff: "Чтобы планировать видео, включите автопилот в настройках.",
    why: "Почему эта тема", story: "Открыть историю", entry: "Открыть в календаре", skip: "Пропустить", skipConfirm: "Пропустить это видео? Уже потраченное не возвращается.", skipLate: "Это видео уже готово или пропущено. Обновите страницу.",
    status: { planned: "Тема выбрана", making: "Создаётся", scheduled: "Готово к публикации", yours: "Изменено вами", failed: "Создать не удалось" },
    problems: {
      credits: "Ждёт кредитов.", budget: "Ждёт: достигнут лимит расходов на ИИ.", daily_limit: "Ждёт: достигнут дневной лимит ИИ.", busy: "Ждёт: сервис занят.", server: "Ждёт: один из сервисов не настроен.", provider: "Сервис ИИ не ответил. Попытка повторится.", storage: "Ждёт: хранилище заполнено. Удалите ненужные видео или истории.", other: "Произошла ошибка. Попытка повторится.",
      script: "Не удалось написать сценарий.", clip: "Не удалось создать клип.", voice: "Не удалось создать озвучку.", reel: "Не удалось собрать Reels.", deleted: "История или видео удалены.", timed_out: "Не удалось закончить вовремя.", no_time: "Не нашлось свободного времени публикации.", stopped: "Автопилот остановился сам: три видео подряд не удалось создать. Посмотрите причины ниже, прежде чем включать его снова.",
    },
    stats: "Результаты в Instagram", statsHint: "Автопилот сравнивает эти числа, когда выбирает темы. Они могут опаздывать до двух дней.", statsEmpty: "Чисел пока нет. Они читаются раз в день, пока автопилот включён.", statsLimited: "Доступны только лайки и комментарии. Для просмотров и охвата нужно дополнительное разрешение Instagram.",
    post: "Название поста", date: "Дата публикации", views: "Просмотры", reach: "Охват", likes: "Лайки", comments: "Комментарии", saved: "Сохранения", shares: "Репосты", untitled: "Без текста", best: "Лучший результат",
    calendarNote: "Автопилот включён и публикует свои видео. Выключить его можно в настройках.", entryNote: "Этот пост подготовил автопилот и сам его опубликует. Если сохранить здесь изменения, пост станет вашим и автопилот больше не будет им заниматься.",
  },
  fields: {
    name: "Название", description: "Описание", descriptionHint: "Что предлагает и чем отличается", instagramUsername: "Имя пользователя в Instagram", niche: "Ниша или категория", targetAudience: "Целевая аудитория",
    targetAudienceHint: "Кто эти люди и что им нужно", languages: "Языки контента", mainLanguage: "Основной язык", mainLanguageHint: "Выбирается первым при создании контента", tone: "Тон общения", personality: "Характер бренда", personalityHint: "Например: заботливый друг, который хорошо разбирается в уходе за кожей",
    guidelines: "Правила общения", guidelinesHint: "Какие слова использовать или избегать, обращение, эмодзи", goals: "Цели контента",
  },
  errors: {
    name: "Напишите название до 80 символов.", description: "Не больше 1000 символов.", instagramUsername: "Только латинские буквы, цифры, точки и подчёркивания, до 30 символов.", niche: "Выберите или напишите нишу до 120 символов.",
    targetAudience: "Не больше 1000 символов.", languages: "Выберите хотя бы один язык.", tone: "Не больше 80 символов.", personality: "Не больше 1000 символов.", guidelines: "Не больше 2000 символов.", goals: "Выберите из списка.",
    userType: "Выберите один из вариантов.", language: "Выберите язык.",
  },
};

export const MESSAGES: Record<ContentLanguage, Messages> = { uz, ru, en };

export const fill = (text: string, values: Record<string, string | number>) => text.replace(/\{(\w+)\}/g, (match, key) => String(values[key] ?? match));

/** A ready-made answer saved in one language, shown in another. What customers wrote themselves stays as it is. */
export function localizeChoice(kind: "niches" | "tones", value: string, language: ContentLanguage): string {
  for (const code of UI_LANGUAGES) {
    const key = Object.entries(MESSAGES[code][kind]).find(([, label]) => label === value)?.[0];
    if (key) return (MESSAGES[language][kind] as Record<string, string>)[key];
  }
  return value;
}
