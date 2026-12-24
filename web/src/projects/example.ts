// Small, self-contained reading sample. It uses the same folder scanner as a local project.
const sample: Record<string,string> = {
  'README.md': '# 书架\n\n读者在页面上借书，库存不足时看到提示。\n\n从 web/Bookshelf.vue 的按钮开始，找到请求路径，再看服务端如何扣减库存。',
  'web/Bookshelf.vue': `<script setup>
import { ref } from 'vue'
import { borrowBook } from './api'

const message = ref('')
async function borrow() {
  const result = await borrowBook(1)
  message.value = result.message
}
</script>

<template>
  <button @click="borrow">借一本书</button>
  <p>{{ message }}</p>
</template>`,
  'web/api.ts': `export async function borrowBook(id: number) {
  const response = await fetch('/books/' + id + '/borrow', {
    method: 'POST'
  })
  return response.json()
}`,
  'server/main.py': `from fastapi import FastAPI
from .service import borrow_book

app = FastAPI()

@app.post("/books/{book_id}/borrow")
def borrow(book_id: int):
    return {"message": borrow_book(book_id)}`,
  'server/service.py': `inventory = {1: 2}

def borrow_book(book_id: int):
    available = inventory.get(book_id, 0)
    if available < 1:
        return "暂无库存"
    inventory[book_id] = available - 1
    return "借阅成功"`,
  'server/tests/test_service.py': `from server.service import borrow_book

def test_missing_book():
    assert borrow_book(999) == "暂无库存"`,
}
export function sampleFolder() {
  return Object.entries(sample).map(([path, text]) => {
    const file = new File([text],path.split('/').pop()!)
    Object.defineProperty(file,'webkitRelativePath',{value:'书架示例/' + path})
    return file
  })
}
