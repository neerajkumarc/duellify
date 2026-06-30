// In-memory cache to pass generated AI Quiz questions across screen transitions
export interface QuizQuestion {
  expression: string; // The question text
  options: string[]; // 4 multiple choice options
  answer: string; // The exact string match of the correct option
}

class QuizCache {
  private questions: QuizQuestion[] = [];
  private topic: string = "";

  setQuestions(questions: QuizQuestion[]) {
    this.questions = questions;
  }

  getQuestions(): QuizQuestion[] {
    return this.questions;
  }

  setTopic(topic: string) {
    this.topic = topic;
  }

  getTopic(): string {
    return this.topic;
  }

  clear() {
    this.questions = [];
    this.topic = "";
  }
}

export const quizCache = new QuizCache();
