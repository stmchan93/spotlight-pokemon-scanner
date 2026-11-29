import { useRouter } from 'expo-router';

import { GradingSubmissionScreen } from '@/features/grading/screens/grading-submission-screen';

export default function GradingSubmissionRoute() {
  const router = useRouter();
  return <GradingSubmissionScreen onClose={() => router.back()} />;
}
