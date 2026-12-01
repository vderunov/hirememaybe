import assert from 'node:assert/strict'
import { test } from 'vitest'
import { plural } from './plural.ts'

test('ukrainian plural forms', () => {
  const f: [string, string, string] = ['вакансію', 'вакансії', 'вакансій']
  assert.deepEqual(
    [0, 1, 2, 4, 5, 11, 12, 21, 22, 25, 101, 112].map(n => plural(n, f)),
    [
      'вакансій',
      'вакансію',
      'вакансії',
      'вакансії',
      'вакансій',
      'вакансій',
      'вакансій',
      'вакансію',
      'вакансії',
      'вакансій',
      'вакансію',
      'вакансій',
    ],
  )
})
