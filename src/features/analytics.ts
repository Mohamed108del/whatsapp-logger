import { getSupabaseClient } from '../supabase';
import { callGroq } from '../services/groq';
import { getSocket } from '../connection';
import { markdownToWhatsApp } from '../utils/formatting';
import { proto } from '@whiskeysockets/baileys';

interface MessageStats {
  totalMessages: number;
  topSenders: { name: string; count: number; percentage: number }[];
  peakHours: { hourRange: string; count: number }[];
  typeDistribution: { type: string; count: number }[];
  aiVibeReview: string;
}

/**
 * Check if analytics are requested
 */
export async function generateGroupAnalytics(
  groupId: string,
  groupName: string,
  senderNumber: string,
  isArabic: boolean = true
): Promise<void> {
  const sock = getSocket();
  if (!sock) return;

  const supabase = getSupabaseClient();
  if (!supabase) {
    const errorMsg = isArabic
      ? `❌ عذرًا، قاعدة بيانات البوت (Supabase) غير متصلة حاليًا. لا يمكن سحب الإحصائيات.`
      : `❌ Sorry, Supabase database is not connected. Statistics are unavailable.`;
    await sock.sendMessage(groupId, { text: errorMsg });
    return;
  }

  // React to show we're compiling stats
  try {
    const headerMsg = isArabic
      ? `📊 *جاري جمع البيانات وإعداد الإحصائيات وتحليل المشاعر بالذكاء الاصطناعي...*`
      : `📊 *Gathering data and analyzing group sentiment...*`;
    await sock.sendMessage(groupId, { text: headerMsg });
  } catch (e) {}

  try {
    const oneWeekAgo = Math.floor((Date.now() - 7 * 24 * 60 * 60 * 1000) / 1000);

    // Fetch all messages from the last 7 days for this group
    const { data: messages, error } = await supabase
      .from('whatsapp_messages')
      .select('sender_name, sender_number, message_type, body, timestamp')
      .eq('chat_id', groupId)
      .gte('timestamp', oneWeekAgo)
      .order('timestamp', { ascending: false });

    if (error) {
      throw error;
    }

    if (!messages || messages.length === 0) {
      const emptyMsg = isArabic
        ? `📈 *إحصائيات المجموعة (آخر 7 أيام)* 📈\n\nلم يتم تسجيل أي رسائل في هذه المجموعة خلال الـ 7 أيام الماضية. البوت يسجل الرسائل النشطة فقط!`
        : `📈 *Group Analytics (Last 7 Days)* 📈\n\nNo messages logged in this group during the past 7 days. Start chatting to build analytics!`;
      await sock.sendMessage(groupId, { text: emptyMsg });
      return;
    }

    const totalMessages = messages.length;

    // 1. Top Senders aggregation
    const senderCounts = new Map<string, { name: string; count: number }>();
    messages.forEach(msg => {
      // Ignore bot outgoing messages in stats to keep it focused on user activity
      if (msg.sender_name === 'Logan (Bot)' || msg.sender_name?.includes('(Bot)')) {
        return;
      }
      const senderKey = msg.sender_number || msg.sender_name || 'Unknown';
      const senderName = msg.sender_name || msg.sender_number || 'Unknown';

      const existing = senderCounts.get(senderKey) || { name: senderName, count: 0 };
      existing.count++;
      senderCounts.set(senderKey, existing);
    });

    const topSenders = Array.from(senderCounts.values())
      .sort((a, b) => b.count - a.count)
      .slice(0, 5)
      .map(s => ({
        name: s.name,
        count: s.count,
        percentage: Math.round((s.count / totalMessages) * 100)
      }));

    // 2. Peak active hours
    const hourCounts = new Array(24).fill(0);
    messages.forEach(msg => {
      const date = new Date(msg.timestamp * 1000);
      // Adjust to Israel / Local time if needed, but relative local JS date works well
      const hour = date.getHours();
      hourCounts[hour]++;
    });

    // Group hours into 4 categories: Night (0-6), Morning (6-12), Afternoon (12-18), Evening (18-24)
    const timeBlocks = [
      { name: isArabic ? '💤 الليل (12am - 6am)' : '💤 Night (12am - 6am)', count: 0 },
      { name: isArabic ? '🌅 الصباح (6am - 12pm)' : '🌅 Morning (6am - 12pm)', count: 0 },
      { name: isArabic ? '☀️ الظهر (12pm - 6pm)' : '☀️ Afternoon (12pm - 6pm)', count: 0 },
      { name: isArabic ? '🌆 المساء (6pm - 12am)' : '🌆 Evening (6pm - 12am)', count: 0 }
    ];

    hourCounts.forEach((count, hour) => {
      if (hour >= 0 && hour < 6) timeBlocks[0].count += count;
      else if (hour >= 6 && hour < 12) timeBlocks[1].count += count;
      else if (hour >= 12 && hour < 18) timeBlocks[2].count += count;
      else timeBlocks[3].count += count;
    });

    // 3. Message Type distribution
    const typeCounts = new Map<string, number>();
    messages.forEach(msg => {
      const type = msg.message_type || 'text';
      typeCounts.set(type, (typeCounts.get(type) || 0) + 1);
    });

    const typeDistribution = Array.from(typeCounts.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([type, count]) => ({ type, count }));

    // 4. AI Sentiment Vibe Review
    // Take a sample of the last 30 text messages to capture the vibe
    const textSample = messages
      .filter(m => m.body && m.message_type === 'text' && !m.sender_name?.includes('(Bot)'))
      .slice(0, 30)
      .reverse()
      .map(m => `${m.sender_name || 'User'}: ${m.body}`)
      .join('\n');

    let aiVibeReview = '';

    if (textSample.trim()) {
      const language = isArabic ? 'Arabic' : 'English';
      const prompt = `You are a hilarious, highly perceptive group psychologist and elite social analyst. Below is a recent chat log sample from the WhatsApp group "${groupName}".
Read the conversation carefully and write an incredibly fun, insightful, and slightly sarcastic 3-sentence "Group Sentiment & Vibe Review" in ${language}.
Focus on:
1. The group's general energy level and current topic.
2. The overall mood (friendly roasting, highly technical, super chilled, gossiping, or asleep).
3. A funny recommendation or joke about the group's style.
Keep it extremely lighthearted and positive. Use relevant emojis. Do not mention exact player names in a negative way.

Chat log sample:
${textSample}`;

      const aiResponse = await callGroq(prompt, false);
      if (aiResponse) {
        aiVibeReview = aiResponse.trim();
      }
    }

    if (!aiVibeReview) {
      aiVibeReview = isArabic
        ? `✨ المجموعة تبدو نشيطة ومتفاعلة بشكل ممتاز، والتواصل يتسم بالإيجابية والمرح!`
        : `✨ The group looks highly active, friendly, and energetic!`;
    }

    // Build the gorgeous statistics report
    let statsReport = isArabic
      ? `📈 *تقرير إحصائيات المجموعة (آخر 7 أيام)* 📈\n` +
        `━━━━━━━━━━━━━━━━━━━━\n\n` +
        `✉️ *إجمالي النشاط:* ${totalMessages} رسالة مسجلة\n\n` +
        `👑 *ملوك التفاعل (الأكثر تفاعلاً):*\n`
      : `📈 *Group Analytics Report (Last 7 Days)* 📈\n` +
        `━━━━━━━━━━━━━━━━━━━━\n\n` +
        `✉️ *Total Messages:* ${totalMessages} messages logged\n\n` +
        `👑 *Top Contributors (Most Active):*\n`;

    if (topSenders.length === 0) {
      statsReport += isArabic ? `- لا توجد بيانات كافية.\n` : `- Not enough data.\n`;
    } else {
      const badges = ['🥇', '🥈', '🥉', '👤', '👤'];
      topSenders.forEach((sender, idx) => {
        statsReport += `${badges[idx]} *${sender.name}*: ${sender.count} رسالة (${sender.percentage}%)\n`;
      });
    }

    statsReport += isArabic
      ? `\n⏰ *أوقات الذروة النشطة:*\n`
      : `\n⏰ *Peak Activity Times:*\n`;

    timeBlocks.forEach(block => {
      const percent = Math.round((block.count / totalMessages) * 100) || 0;
      statsReport += `- ${block.name}: ${percent}%\n`;
    });

    statsReport += isArabic
      ? `\n🎨 *أنواع الرسائل المشتركة:*\n`
      : `\n🎨 *Message Type Distribution:*\n`;

    typeDistribution.slice(0, 4).forEach(typeObj => {
      const friendlyTypeMap: Record<string, string> = {
        text: isArabic ? 'نصوص 📝' : 'Texts 📝',
        image: isArabic ? 'صور 📷' : 'Images 📷',
        video: isArabic ? 'فيديوهات 🎬' : 'Videos 🎬',
        audio: isArabic ? 'مقاطع صوتية 🎵' : 'Audio 🎵',
        voice: isArabic ? 'رسائل صوتية 🎤' : 'Voice notes 🎤',
        sticker: isArabic ? 'ملصقات 👾' : 'Stickers 👾'
      };
      const friendlyName = friendlyTypeMap[typeObj.type] || typeObj.type;
      statsReport += `- ${friendlyName}: ${typeObj.count}\n`;
    });

    statsReport += isArabic
      ? `\n🧠 *التحليل النفسي والمزاج العام (بذكاء لוגן) 🎭:*\n`
      : `\n🧠 *Logan's AI Group Sentiment & Vibe Review 🎭:*\n`;

    statsReport += `_"${aiVibeReview}"_\n\n` +
      `━━━━━━━━━━━━━━━━━━━━\n` +
      (isArabic
        ? `💡 تم إعداد هذا التقرير تلقائيًا بناءً على رسائلكم المسجلة بالكامل خلال الأسبوع الماضي.`
        : `💡 This report was generated automatically based on messages logged during the past 7 days.`);

    await sock.sendMessage(groupId, { text: markdownToWhatsApp(statsReport) });

  } catch (err) {
    console.error('[ANALYTICS] Failed to generate stats:', err);
    const errorMsg = isArabic
      ? `❌ عذرًا، فشل تجميع الإحصائيات حاليًا بسبب مشكلة تقنية. يرجى المحاولة لاحقًا.`
      : `❌ Sorry, failed to generate statistics due to a technical issue. Please try again later.`;
    await sock.sendMessage(groupId, { text: errorMsg });
  }
}
