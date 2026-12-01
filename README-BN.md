# Hermes RFP Agent – বাংলা নির্দেশিকা

এটি Hermes Agent-ভিত্তিক একটি প্রাথমিক Starter Scaffold। এটি এখনো Deploy করা বা Production-ready নয়।

## Architecture
- Hermes Agent: RFP research করবে।
- Discord: Slash Command দিয়ে নিয়ন্ত্রণ।
- Cloudflare Worker: Discord interaction ও task management।
- Cloudflare D1: state ও task সংরক্ষণ।
- GitHub Actions: নির্দিষ্ট বিরতিতে অস্থায়ী Cloud Runner চালাবে।

## গুরুত্বপূর্ণ সীমাবদ্ধতা
- প্রতি ৩০ মিনিটের scheduled run মানে ২৪/৭ অবিচ্ছিন্ন চালু থাকা নয়।
- এটি Persistent Discord Gateway Bot নয়; Bot অনলাইন না-ও দেখাতে পারে।
- Gmail integration, ব্যক্তিগত Excel import এবং production hardening এখনো যোগ করা হয়নি।
- API Key, Token বা ব্যক্তিগত lead data GitHub-এ commit করবেন না।

প্রথমে GitHub-এ কোড রাখুন, তারপর Cloudflare D1 ও Worker, Discord Application এবং GitHub Actions configure করুন। সবকিছু পরীক্ষা না করে `/on` ব্যবহার করবেন না।
