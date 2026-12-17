'use client';

import { useSearchParams } from 'next/navigation';
import Result from '../app/Result';

export function OpenRouterResult() {
  const result = useSearchParams().get('models');
  if (result === 'connected') return <Result>OpenRouter connected.</Result>;
  if (result === 'error')
    return <Result alert>Could not connect OpenRouter. Try again in a paper’s settings.</Result>;
  return null;
}
