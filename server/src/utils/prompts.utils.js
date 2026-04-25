export const parseGeminiJSON = (text) => {
  try {
    let cleanText = text.trim();

    if (cleanText.startsWith('```')) {
      cleanText = cleanText.replace(/^```(?:json)?\s*\n?/, '');
      cleanText = cleanText.replace(/\n?```\s*$/, '');
    }

    const firstArrayIndex = cleanText.indexOf('[');
    const firstObjectIndex = cleanText.indexOf('{');
    const firstJsonIndexCandidates = [firstArrayIndex, firstObjectIndex].filter(
      (index) => index >= 0
    );

    if (firstJsonIndexCandidates.length > 0) {
      const firstJsonIndex = Math.min(...firstJsonIndexCandidates);
      const openChar = cleanText[firstJsonIndex];
      const closeChar = openChar === '[' ? ']' : '}';
      const lastJsonIndex = cleanText.lastIndexOf(closeChar);

      if (lastJsonIndex > firstJsonIndex) {
        cleanText = cleanText.slice(firstJsonIndex, lastJsonIndex + 1);
      }
    }

    return JSON.parse(cleanText.trim());
  } catch (error) {
    console.error('Failed to parse Gemini JSON response:', error.message);
    console.error('Raw text was:', text);
    throw new Error('Failed to parse AI response. The AI returned an unexpected format.');
  }
};
