import { getSocket, isConnected, isStable } from '../connection';
import { callGroq } from '../services/groq';
import { markdownToWhatsApp } from '../utils/formatting';
import * as fs from 'fs';
import * as path from 'path';
import { proto } from '@whiskeysockets/baileys';

type MessageKey = proto.IMessageKey;

interface TriviaQuestion {
  question: string;
  options: {
    A: string;
    B: string;
    C: string;
    D: string;
  };
  correctAnswer: 'A' | 'B' | 'C' | 'D';
  explanation: string;
}

interface PlayerScore {
  name: string;
  points: number;
}

interface TriviaGame {
  groupId: string;
  groupName: string;
  questions: TriviaQuestion[];
  currentQuestionIndex: number;
  scores: Map<string, PlayerScore>; // Map senderNumber -> score
  currentQuestionMessageId: string | null;
  answeredUsers: Set<string>; // Set of senderNumbers who answered the current question
  timer: NodeJS.Timeout | null;
}

// Active games in memory (groupId -> TriviaGame)
const activeGames = new Map<string, TriviaGame>();

// Path to persistent lifetime leaderboard
const LEADERBOARD_PATH = path.join(process.cwd(), 'trivia_leaderboard.json');

/**
 * Load lifetime leaderboard from JSON file
 */
function loadLeaderboard(): Record<string, { name: string; score: number }> {
  try {
    if (fs.existsSync(LEADERBOARD_PATH)) {
      const data = fs.readFileSync(LEADERBOARD_PATH, 'utf-8');
      return JSON.parse(data);
    }
  } catch (err) {
    console.error('[TRIVIA] Failed to load leaderboard:', err);
  }
  return {};
}

/**
 * Save lifetime leaderboard to JSON file
 */
function saveLeaderboard(leaderboard: Record<string, { name: string; score: number }>) {
  try {
    fs.writeFileSync(LEADERBOARD_PATH, JSON.stringify(leaderboard, null, 2), 'utf-8');
  } catch (err) {
    console.error('[TRIVIA] Failed to save leaderboard:', err);
  }
}

/**
 * Update a user's lifetime score
 */
function updateLifetimeScore(number: string, name: string, points: number) {
  const leaderboard = loadLeaderboard();
  const normalized = number.replace(/[^0-9]/g, '');
  if (!leaderboard[normalized]) {
    leaderboard[normalized] = { name, score: 0 };
  }
  leaderboard[normalized].score += points;
  // Ensure we keep the most recent name
  leaderboard[normalized].name = name;
  saveLeaderboard(leaderboard);
}

/**
 * Get the lifetime leaderboard formatted as a beautiful message
 */
export function getLifetimeLeaderboardMsg(isArabic: boolean = true): string {
  const leaderboard = loadLeaderboard();
  const sorted = Object.entries(leaderboard)
    .sort((a, b) => b[1].score - a[1].score)
    .slice(0, 10);

  if (sorted.length === 0) {
    return isArabic
      ? `🏆 *لوحة شرف تحدي المعلومات* 🏆\n\nلا يوجد لاعبون مسجلون بعد. كن أول من يبدأ اللعب! 🎮`
      : `🏆 *Trivia Hall of Fame* 🏆\n\nNo players registered yet. Be the first to start a game! 🎮`;
  }

  let msg = isArabic
    ? `🏆 *لوحة شرف تحدي المعلومات (أفضل 10 لاعبين)* 🏆\n\n`
    : `🏆 *Trivia Hall of Fame (Top 10 Players)* 🏆\n\n`;

  const medals = ['🥇', '🥈', '🥉', '🎖️', '🎖️', '🎖️', '🎖️', '🎖️', '🎖️', '🎖️'];
  sorted.forEach(([_, player], idx) => {
    msg += `${medals[idx] || '▪️'} *${player.name}*: ${player.score} ${isArabic ? 'نقطة' : 'points'}\n`;
  });

  return msg;
}

/**
 * Check if a group currently has an active game
 */
export function isTriviaGameActive(groupId: string): boolean {
  return activeGames.has(groupId);
}

/**
 * Start a trivia game in a group
 */
export async function startTriviaGame(
  groupId: string,
  groupName: string,
  senderNumber: string,
  senderName: string,
  requestedTopic: string = '',
  isArabic: boolean = true
): Promise<void> {
  const sock = getSocket();
  if (!sock) return;

  if (activeGames.has(groupId)) {
    const activeMsg = isArabic
      ? `⚠️ هناك لعبة جارية بالفعل في هذه المجموعة! يرجى الانتظار حتى تنتهي.`
      : `⚠️ A trivia game is already active in this group! Please wait for it to finish.`;
    await sock.sendMessage(groupId, { text: activeMsg });
    return;
  }

  const announcingMsg = isArabic
    ? `🎮 *استعدوا! تحدي المعلومات من لוגן يبدأ الآن!* 🎮\n\n` +
      `📌 *الموضوع:* ${requestedTopic || 'معلومات عامة وثقافة'}\n` +
      `📝 *الأسئلة:* 5 أسئلة خيارات متعددة.\n` +
      `⏱️ *الوقت:* 25 ثانية لكل سؤال.\n\n` +
      `⏳ *جاري تحضير الأسئلة المخصصة بالذكاء الاصطناعي...*`
    : `🎮 *Get ready! Logan Trivia Challenge starts now!* 🎮\n\n` +
      `📌 *Topic:* ${requestedTopic || 'General Knowledge'}\n` +
      `📝 *Questions:* 5 multiple-choice questions.\n` +
      `⏱️ *Time:* 25 seconds per question.\n\n` +
      `⏳ *Generating custom AI questions...*`;

  await sock.sendMessage(groupId, { text: announcingMsg });

  try {
    // Generate questions using Groq
    const language = isArabic ? 'Arabic' : 'English';
    const topic = requestedTopic || 'General knowledge, technology, space, history, and science';

    const systemPrompt = `You are an elite Trivia Host. Generate exactly 5 unique, highly engaging multiple-choice trivia questions in ${language} language about the topic: "${topic}".
Ensure questions range from medium to hard, covering fascinating facts.
Format the output STRICTLY as a raw JSON array of objects. Do not wrap it in markdown code blocks (\`\`\`json etc.) and do not write any additional introductory or explanatory text.
Each question object MUST match this EXACT TypeScript structure:
{
  "question": "The question text",
  "options": {
    "A": "Option A text",
    "B": "Option B text",
    "C": "Option C text",
    "D": "Option D text"
  },
  "correctAnswer": "A", // Must be exactly 'A', 'B', 'C', or 'D'
  "explanation": "A fascinating explanation or fun fact about the correct answer"
}`;

    const groqResponse = await callGroq(systemPrompt, false);
    if (!groqResponse) {
      throw new Error('Groq returned empty response');
    }

    // Clean up response if LLM accidentally included markdown fences
    let cleanedJson = groqResponse.trim();
    if (cleanedJson.startsWith('```')) {
      cleanedJson = cleanedJson.replace(/^```[a-zA-Z]*\n/, '').replace(/\n```$/, '');
    }

    const questions: TriviaQuestion[] = JSON.parse(cleanedJson);
    if (!Array.isArray(questions) || questions.length === 0) {
      throw new Error('Invalid JSON format or empty array');
    }

    // Initialize game state
    const game: TriviaGame = {
      groupId,
      groupName,
      questions,
      currentQuestionIndex: 0,
      scores: new Map(),
      currentQuestionMessageId: null,
      answeredUsers: new Set(),
      timer: null
    };

    activeGames.set(groupId, game);

    // Start with the first question
    await sendNextQuestion(groupId, isArabic);

  } catch (err) {
    console.error('[TRIVIA] Failed to start game:', err);
    const errorMsg = isArabic
      ? `❌ عذرًا، فشل توليد الأسئلة حاليًا. يرجى المحاولة مرة أخرى لاحقًا.`
      : `❌ Sorry, failed to generate questions. Please try again later.`;
    await sock.sendMessage(groupId, { text: errorMsg });
    activeGames.delete(groupId);
  }
}

/**
 * Post the current question in the group
 */
async function sendNextQuestion(groupId: string, isArabic: boolean): Promise<void> {
  const sock = getSocket();
  const game = activeGames.get(groupId);
  if (!sock || !game) return;

  const currentQ = game.questions[game.currentQuestionIndex];
  game.answeredUsers.clear();

  const header = isArabic
    ? `❓ *السؤال ${game.currentQuestionIndex + 1}/5:*`
    : `❓ *Question ${game.currentQuestionIndex + 1}/5:*`;

  const questionText = `*${currentQ.question}*\n\n` +
    `🔴 *A)* ${currentQ.options.A}\n` +
    `🟢 *B)* ${currentQ.options.B}\n` +
    `🔵 *C)* ${currentQ.options.C}\n` +
    `🟡 *D)* ${currentQ.options.D}\n\n` +
    (isArabic
      ? `💡 _أرسل الحرف الصحيح (A, B, C, D) للرد!_`
      : `💡 _Send the correct letter (A, B, C, D) to answer!_`);

  const sentMessage = await sock.sendMessage(groupId, {
    text: `${header}\n${questionText}`
  });

  game.currentQuestionMessageId = sentMessage?.key?.id || null;

  // Start question timer (25 seconds)
  game.timer = setTimeout(() => {
    revealAnswer(groupId, isArabic);
  }, 25000);
}

/**
 * Intercept message as a potential answer
 */
export function handleTriviaMessage(
  groupId: string,
  senderNumber: string,
  senderName: string,
  messageBody: string,
  quotedMessageId?: string
): boolean {
  const game = activeGames.get(groupId);
  if (!game) return false;

  // Clean the response
  const cleaned = messageBody.trim().toUpperCase();

  // Validate answer format (must be A, B, C, or D)
  const validAnswers = ['A', 'B', 'C', 'D'];
  
  // If they quoted the question message, allow any answer matching A/B/C/D in their text
  let guessedLetter: string | null = null;
  
  if (quotedMessageId && game.currentQuestionMessageId === quotedMessageId) {
    // Direct reply to the question
    if (validAnswers.includes(cleaned[0])) {
      guessedLetter = cleaned[0];
    }
  } else {
    // If not a quote, they must write exactly one of the letters (A, B, C, D) 
    // to avoid false positives during normal conversation
    if (cleaned.length === 1 && validAnswers.includes(cleaned)) {
      guessedLetter = cleaned;
    }
  }

  if (!guessedLetter) {
    return false; // Not a valid answer format
  }

  const normalizedSender = senderNumber.replace(/[^0-9]/g, '');

  // Check if they already answered this question
  if (game.answeredUsers.has(normalizedSender)) {
    return true; // Already voted, ignore but swallow the message
  }

  const currentQ = game.questions[game.currentQuestionIndex];
  const isCorrect = guessedLetter === currentQ.correctAnswer;

  if (!game.scores.has(normalizedSender)) {
    game.scores.set(normalizedSender, { name: senderName, points: 0 });
  }

  const player = game.scores.get(normalizedSender)!;
  player.name = senderName; // keep most up to date name

  const sock = getSocket();

  if (isCorrect) {
    // First correct answer gets 3 points, others get 1
    const isFirstCorrect = Array.from(game.answeredUsers.values()).length === 0;
    const pointsAwarded = isFirstCorrect ? 3 : 1;
    player.points += pointsAwarded;

    // React with success emoji
    if (sock) {
      sock.sendMessage(groupId, {
        react: { text: isFirstCorrect ? '🥇' : '✅', key: { remoteJid: groupId, id: game.currentQuestionMessageId } }
      }).catch(() => {});
    }
  } else {
    // Wrong answer gets -1 points
    player.points -= 1;
    if (sock) {
      sock.sendMessage(groupId, {
        react: { text: '❌', key: { remoteJid: groupId, id: game.currentQuestionMessageId } }
      }).catch(() => {});
    }
  }

  // Mark user as answered
  game.answeredUsers.add(normalizedSender);

  // If everyone answered, end the timer early
  // (In public groups we still wait out the timer, but we could short-circuit if we want)

  return true; // Swallowed message
}

/**
 * End the current question, display answer and show standings
 */
async function revealAnswer(groupId: string, isArabic: boolean): Promise<void> {
  const sock = getSocket();
  const game = activeGames.get(groupId);
  if (!sock || !game) return;

  if (game.timer) {
    clearTimeout(game.timer);
    game.timer = null;
  }

  const currentQ = game.questions[game.currentQuestionIndex];
  
  // Format current question's standing
  let revealMsg = isArabic
    ? `🔔 *انتهى الوقت!* 🔔\n\n` +
      `✅ الإجابة الصحيحة هي: *${currentQ.correctAnswer}) ${currentQ.options[currentQ.correctAnswer]}*\n\n` +
      `💡 *معلومة ممتعة:* ${currentQ.explanation}\n\n` +
      `📊 *جدول النقاط الحالي:*`
    : `🔔 *Time's up!* 🔔\n\n` +
      `✅ The correct answer was: *${currentQ.correctAnswer}) ${currentQ.options[currentQ.correctAnswer]}*\n\n` +
      `💡 *Fun Fact:* ${currentQ.explanation}\n\n` +
      `📊 *Current Standings:*`;

  if (game.scores.size === 0) {
    revealMsg += isArabic ? `\n(لا توجد إجابات مسجلة بعد 💤)` : `\n(No answers registered yet 💤)`;
  } else {
    const sorted = Array.from(game.scores.values()).sort((a, b) => b.points - a.points);
    sorted.forEach((player, idx) => {
      revealMsg += `\n${idx + 1}. *${player.name}*: ${player.points} ${isArabic ? 'نقطة' : 'pts'}`;
    });
  }

  await sock.sendMessage(groupId, { text: markdownToWhatsApp(revealMsg) });

  // Move to next question
  game.currentQuestionIndex++;

  if (game.currentQuestionIndex < game.questions.length) {
    // Wait 5 seconds and send next question
    setTimeout(() => {
      sendNextQuestion(groupId, isArabic);
    }, 6000);
  } else {
    // End of game
    setTimeout(() => {
      finishGame(groupId, isArabic);
    }, 4000);
  }
}

/**
 * Finish the game, announce winners, update lifetime scores, and clean up
 */
async function finishGame(groupId: string, isArabic: boolean): Promise<void> {
  const sock = getSocket();
  const game = activeGames.get(groupId);
  if (!sock || !game) return;

  const sorted = Array.from(game.scores.entries()).sort((a, b) => b[1].points - a[1].points);

  let endMsg = isArabic
    ? `🏁 *انتهت اللعبة! شكرًا لمشاركتكم!* 🏁\n\n🏆 *النتائج النهائية للمباراة:*`
    : `🏁 *Game Over! Thanks for playing!* 🏁\n\n🏆 *Final Match Standings:*`;

  if (sorted.length === 0) {
    endMsg += isArabic ? `\n\nلم يربح أحد في هذا التحدي. 💤` : `\n\nNo winners in this challenge. 💤`;
  } else {
    const medals = ['🥇', '🥈', '🥉', '🎖️', '🎖️'];
    sorted.forEach(([num, player], idx) => {
      endMsg += `\n${medals[idx] || '▪️'} *${player.name}*: ${player.points} ${isArabic ? 'نقطة' : 'pts'}`;
      // Update lifetime score in leaderboard
      updateLifetimeScore(num, player.name, player.points);
    });
  }

  endMsg += `\n\n` + (isArabic
    ? `💡 تم تحديث لوحة الشرف العامة! اكتب *@Logan لوحة الشرف* لرؤية المتصدرين التاريخيين.`
    : `💡 Global leaderboard updated! Type *@Logan leaderboard* to see top players of all time.`);

  await sock.sendMessage(groupId, { text: markdownToWhatsApp(endMsg) });

  // Clean up
  activeGames.delete(groupId);
}
