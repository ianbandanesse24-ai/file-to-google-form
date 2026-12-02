export type QuizQuestionType =
  | 'multiple_choice'
  | 'short_answer'
  | 'matching'
  | 'essay'
  | 'true_false';

export interface QuizQuestion {
  id: string;
  number: number;
  type: QuizQuestionType;
  question_text: string;
  options: string[];
  matching_rows: string[];
  matching_columns: string[];
  correct_answer: string;
  points: number;
  image_ref?: string;
  image_note?: string;
  image_page?: number;
  image_box?: number[];
}

export interface QuizSettings {
  title: string;
  description: string;
  shuffle_questions: boolean;
  limit_one_response: boolean;
  show_score: boolean;
  default_points: number;
}

export interface GeneratedQuiz {
  settings: QuizSettings;
  questions: QuizQuestion[];
  sourceMode: 'extracted' | 'generated';
  summaryNote?: string;
}
