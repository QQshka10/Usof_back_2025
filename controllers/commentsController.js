const db = require('../databases/db');

const createComment = (req, res) => {
  const postId = req.params.id;
  const userId = req.user.id;
  const { content } = req.body;

  if (!content) {
    return res.status(400).json({ message: 'Текст коментаря обов\'язковий' });
  }

  const checkPostQuery = 'SELECT locked, status FROM posts WHERE id = ?';
  db.query(checkPostQuery, [postId], (err, results) => {
    if (err) {
      console.error(err);
      return res.status(500).json({ message: 'Помилка при перевірці поста' });
    }
    if (results.length === 0) {
      return res.status(404).json({ message: 'Пост не знайдено' });
    }

    const post = results[0];
    if (post.status !== 'active') {
      return res.status(403).json({ message: 'Не можна коментувати неактивний пост' });
    }
    if (post.locked) {
      return res.status(403).json({ message: 'Коментарі до цього поста закриті' });
    }

    const insertQuery = `
      INSERT INTO comments (post_id, author_id, content, status)
      VALUES (?, ?, ?, 'active')
    `;
    db.query(insertQuery, [postId, userId, content], (err, result) => {
      if (err) {
        console.error(err);
        return res.status(500).json({ message: 'Помилка при створенні коментаря' });
      }
      res.status(201).json({
        message: 'Коментар створено',
        commentId: result.insertId,
        postId,
        userId,
        content,
      });
    });
  });
};

const getCommentsByPost = (req, res) => {
  const postId = req.params.id;

  const query = `
    SELECT c.id, c.content, c.status, c.created_at, u.id AS userId, u.login AS userLogin
    FROM comments c
    JOIN users u ON c.author_id = u.id
    WHERE c.post_id = ?
    ORDER BY c.created_at ASC
  `;

  db.query(query, [postId], (err, results) => {
    if (err) return res.status(500).json({ message: err.message });
    res.json(results);
  });
};

const updateComment = (req, res) => {
  const commentId = req.params.id;
  const user = req.user;
  const { status, content } = req.body;

  const querySelect = 'SELECT * FROM comments WHERE id = ?';
  db.query(querySelect, [commentId], (err, results) => {
    if (err) return res.status(500).json({ message: err.message });
    if (results.length === 0) return res.status(404).json({ message: 'Коментар не знайдено' });

    const comment = results[0];
    const isAdmin = user.role === 'admin';
    const isAuthor = comment.author_id === user.id;
    const createdAt = new Date(comment.created_at);
    const now = new Date();
    const tenMinutes = 10 * 60 * 1000;

    if (!isAdmin && !(isAuthor && now - createdAt <= tenMinutes)) {
      return res.status(403).json({ message: 'Немає доступу' });
    }

    let fields = [];
    let values = [];

    if (isAdmin) {
      if (status && ['active','inactive'].includes(status)) {
        fields.push('status = ?');
        values.push(status);
      } else {
        return res.status(400).json({ message: 'Адмін може змінювати тільки статус (active/inactive)' });
      }
    }

    if (isAuthor && now - createdAt <= tenMinutes) {
      if (content) {
        fields.push('content = ?');
        values.push(content);
      }
    }

    if (fields.length === 0) {
      return res.status(400).json({ message: 'Немає що оновлювати' });
    }

    values.push(commentId);
    const queryUpdate = `UPDATE comments SET ${fields.join(', ')} WHERE id = ?`;

    db.query(queryUpdate, values, (err2) => {
      if (err2) return res.status(500).json({ message: err2.message });
      res.json({ message: 'Коментар оновлено' });
    });
  });
};

const deleteComment = (req, res) => {
  const commentId = req.params.id;
  const userId = req.user.id;
  const userRole = req.user.role;

  const queryCheck = 'SELECT author_id FROM comments WHERE id = ?';
  db.query(queryCheck, [commentId], (err, results) => {
    if (err) return res.status(500).json({ message: err.message });
    if (results.length === 0) return res.status(404).json({ message: 'Коментар не знайдено' });

    const authorId = results[0].author_id;

    if (userRole !== 'admin' && authorId !== userId) {
      return res.status(403).json({ message: 'Немає доступу' });
    }

    const queryDelete = 'DELETE FROM comments WHERE id = ?';
    db.query(queryDelete, [commentId], (err) => {
      if (err) return res.status(500).json({ message: err.message });
      res.json({ message: 'Коментар видалено' });
    });
  });
};

const changeStatus = (req, res) => {
  const commentId = parseInt(req.params.id, 10);
  const { status } = req.body;

  if (!['active', 'inactive'].includes(status)) {
    return res.status(400).json({ message: 'Некоректний статус' });
  }

  const query = 'UPDATE comments SET status = ? WHERE id = ?';
  db.query(query, [status, commentId], (err, result) => {
    if (err) return res.status(500).json({ message: 'Помилка при зміні статусу' });
    if (result.affectedRows === 0) return res.status(404).json({ message: 'Коментар не знайдено' });

    res.json({ message: `Статус коментаря оновлено на ${status}` });
  });
};

module.exports = { createComment, getCommentsByPost, updateComment, deleteComment, changeStatus };
