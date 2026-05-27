import fs from 'fs';
import path from 'path';
import crypto from 'crypto';

const TEMP_DIR = path.join(process.cwd(), 'tmp');

// Ensure tmp directory exists
if (!fs.existsSync(TEMP_DIR)) {
  fs.mkdirSync(TEMP_DIR, { recursive: true });
}

/**
 * Translate a prompt into English using Groq API for better image generation accuracy
 */
async function translateToEnglish(prompt: string): Promise<string> {
  const apiKey = process.env.GROQ_API_KEY;
  if (!apiKey) return prompt;

  try {
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: 'llama3-8b-8192', // Use a fast, small model for translation
        messages: [
          {
            role: 'system',
            content: 'You are a translation assistant. Translate the user prompt describing an image into concise English. Respond ONLY with the translated English description. Do not add quotes, introductions, explanations, or any extra text.'
          },
          { role: 'user', content: prompt }
        ],
        max_tokens: 150
      })
    });

    if (!response.ok) return prompt;

    const data = await response.json() as any;
    const translated = data.choices?.[0]?.message?.content?.trim();
    if (translated) {
      console.log(`[IMAGE-GEN] Translated prompt: "${prompt}" -> "${translated}"`);
      return translated;
    }
  } catch (err) {
    console.error('[IMAGE-GEN] Translation failed:', err);
  }

  return prompt;
}

/**
 * Generate an image from a description using Pollinations.ai (Free & zero-config)
 * @param prompt The description of the image to generate
 * @returns File path of the downloaded image, or null on failure
 */
export async function generateAIImage(prompt: string): Promise<string | null> {
  try {
    console.log(`[IMAGE-GEN] Generating image for prompt: "${prompt}"`);
    
    // Translate prompt to English first
    const englishPrompt = await translateToEnglish(prompt);
    
    // URL encode prompt for safe URL query
    const encodedPrompt = encodeURIComponent(englishPrompt);
    const url = `https://image.pollinations.ai/prompt/${encodedPrompt}?width=1024&height=1024&nologo=true&private=true`;

    console.log(`[IMAGE-GEN] Fetching image from Pollinations.ai...`);
    const response = await fetch(url);

    if (!response.ok) {
      console.error(`[IMAGE-GEN] Failed to fetch image: ${response.status} ${response.statusText}`);
      return null;
    }

    const arrayBuffer = await response.arrayBuffer();
    const buffer = Buffer.from(arrayBuffer);

    // Save to temp file with random name
    const filename = `gen-${crypto.randomBytes(8).toString('hex')}.jpg`;
    const filePath = path.join(TEMP_DIR, filename);
    
    fs.writeFileSync(filePath, buffer);
    console.log(`[IMAGE-GEN] Image saved successfully to: ${filePath} (${buffer.length} bytes)`);

    return filePath;
  } catch (error) {
    console.error('[IMAGE-GEN] Generation failed:', error);
    return null;
  }
}
