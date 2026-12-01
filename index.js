require('dotenv').config();
const express = require('express');
const path = require('path');


const app = express();
const PORT = process.env.PORT || 3000;

app.get('/', (req, res) => {
  res.sendFile(path.join(__dirname, 'index.html'));
});
// Serve public assets only, not server modules, migrations or configuration.
app.use('/images', express.static(path.join(__dirname, 'images')));
for (const filename of ['styles.css', 'app.js', 'content.js', 'inquiry-form.js']) {
  app.get('/' + filename, (req, res) => res.sendFile(path.join(__dirname, filename)));
}
const knex = require('knex')(require('./knexfile'));
const { validate, saveInquiry } = require('./server/inquiries');
app.post('/api/inquiries', express.json({ limit: '32kb' }), async (req, res) => {
  const { errors, data } = validate(req.body || {});
  if (Object.keys(errors).length) return res.status(400).json({ errors });
  try {
    await saveInquiry(knex, data);
    return res.status(201).json({ message: 'Thank you! Your inquiry has been received.' });
  } catch (err) {
    console.error('Inquiry database error:', err.code || 'unknown');
    return res.status(503).json({ message: 'We could not save your inquiry right now. Please try again.' });
  }
});

app.get('/db-test', async (req, res) => {
  try {
    const result = await knex.raw('select now()');
    res.send('Database connected! Time: ' + result.rows[0].now);
  } catch (err) {
    res.status(500).send('Connection failed: ' + err.message);
  }
});

app.listen(PORT, () => {
  console.log(`Server running on port ${PORT}`);
});


