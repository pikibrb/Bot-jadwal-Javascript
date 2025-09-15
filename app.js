const fs = require("fs");
const path = require("path");
const axios = require("axios");
const schedule = require("node-schedule");
require("dotenv").config();
const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
} = require("discord.js");
const mysql = require("mysql2");

const SAVE_DIR = path.join(__dirname, "downloads");
const DAYS = ["Minggu", "Senin", "Selasa", "Rabu", "Kamis", "Jumat", "Sabtu"];
const TARGET_USER_ID = process.env.MY_DISCORD_ID;

// Ensure SAVE_DIR exists
if (!fs.existsSync(SAVE_DIR)) {
  fs.mkdirSync(SAVE_DIR);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
  ],
});

const db = mysql.createPool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASS,
  database: process.env.DB_NAME,
  waitForConnections: true,
  connectionLimit: 10,
});

client.once("ready", async () => {
  console.log(`🤖 Bot login sebagai ${client.user.tag}`);

  const channelId = process.env.MY_CHANNEL_ID;
  const channel = client.channels.cache.get(channelId);
  if (channel) {
    const embed = new EmbedBuilder()
      .setColor(0x00ffcc)
      .setTitle("🤖 Bot Online")
      .setDescription("Halo semuanya! Aku sudah online dan siap membantu 🚀")
      .setTimestamp();
    channel.send({ embeds: [embed] });
  }

  setInterval(checkReminder, 60 * 1000);
});

client.on("messageCreate", async (message) => {
  if (message.author.bot) return;

  // ------------------- Auto Download Attachment -------------------
  if (message.attachments.size > 0) {
    const attachment = message.attachments.first();
    const fileName = attachment.name;
    const fileUrl = attachment.url;

    // Tentukan kategori file (otomatis berdasarkan ekstensi)
    let category = "Others";
    if (/\.(jpg|jpeg|png|gif)$/i.test(fileName)) category = "Images";
    else if (/\.(pdf|docx?|txt|pptx?)$/i.test(fileName)) category = "Documents";
    else if (/\.(zip|rar)$/i.test(fileName)) category = "Archives";

    const savePath = path.join(SAVE_DIR, category, fileName);

    // Konfirmasi dulu ke user
    const confirmMsg = await message.reply(
      `📎 Kamu mengupload file **${fileName}**.\n` +
      `➡️ Apakah kamu ingin menyimpannya di kategori **${category}**? (ya/tidak)`
    );

    const collector = message.channel.createMessageCollector({
      filter: m => m.author.id === message.author.id,
      time: 15000
    });

    collector.on("collect", async m => {
      if (m.content.toLowerCase() === "ya") {
        const res = await fetch(fileUrl);
        const buffer = Buffer.from(await res.arrayBuffer());
        fs.writeFileSync(savePath, buffer);

        await message.reply(`✅ File **${fileName}** berhasil disimpan di folder **${category}**.`);
        collector.stop("done");
      } else if (m.content.toLowerCase() === "tidak") {
        await message.reply("❌ Penyimpanan file dibatalkan.");
        collector.stop("cancel");
      }
    });

    collector.on("end", (_, reason) => {
      if (reason !== "done" && reason !== "cancel") {
        message.reply("⌛ Waktu habis, file tidak disimpan.");
      }
    });
  }

  // --- !download <kategori> <nama_file> ---
  if (message.content.startsWith("!download")) {
    const args = message.content.split(" ");
    if (args.length < 3) {
      return message.reply("❌ Format salah! Gunakan: `!download <kategori> <nama_file>`");
    }

    const category = args[1];
    const fileNameWithoutExt = args.slice(2).join(" "); // nama file tanpa ekstensi
    const dirPath = path.join(SAVE_DIR, category);

    if (!fs.existsSync(dirPath)) {
      return message.reply(`❌ Kategori **${category}** tidak ditemukan.`);
    }

    const files = fs.readdirSync(dirPath);
    const matches = files.filter(f => path.parse(f).name.toLowerCase() === fileNameWithoutExt.toLowerCase());

    if (matches.length === 0) {
      return message.reply(`❌ File **${fileNameWithoutExt}** di kategori **${category}** tidak ditemukan.`);
    }

    // Kalau hanya 1 file cocok → langsung kirim
    if (matches.length === 1) {
      const filePath = path.join(dirPath, matches[0]);
      return message.reply({
        content: `📥 Berikut file yang kamu minta: **${matches[0]}**`,
        files: [filePath]
      });
    }

    // Kalau lebih dari 1 file cocok → tampilkan pilihan dengan tombol
    const embed = new EmbedBuilder()
      .setColor(0x2ecc71)
      .setTitle(`📂 Pilih File: ${fileNameWithoutExt}`)
      .setDescription(
        matches.map((f, i) => `**${i + 1}.** ${f}`).join("\n") +
        `\n\nKlik tombol di bawah untuk memilih file yang ingin didownload.`
      );

    const row = new ActionRowBuilder();
    matches.forEach((f, i) => {
      row.addComponents(
        new ButtonBuilder()
          .setCustomId(`download_${i}`)
          .setLabel(`${i + 1}`)
          .setStyle(ButtonStyle.Primary)
      );
    });

    const replyMsg = await message.reply({ embeds: [embed], components: [row] });

    // Buat collector untuk handle tombol
    const collector = replyMsg.createMessageComponentCollector({
      filter: i => i.user.id === message.author.id,
      time: 15000
    });

    collector.on("collect", async i => {
      const index = parseInt(i.customId.split("_")[1]);
      const selectedFile = matches[index];
      const filePath = path.join(dirPath, selectedFile);

      await i.update({ content: `📥 Kamu memilih: **${selectedFile}**`, embeds: [], components: [] });
      await message.channel.send({ files: [filePath] });
      collector.stop("done");
    });

    collector.on("end", (collected, reason) => {
      if (reason !== "done") {
        replyMsg.edit({ content: "⌛ Waktu habis. Silakan ulangi perintah `!download`.", embeds: [], components: [] });
      }
    });
  }

  // ------------------- Command untuk lihat file -------------------
  // --- !lihatfile ---
  if (message.content === "!lihatfile") {
    const categories = fs.readdirSync(SAVE_DIR, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);

    if (categories.length === 0) {
      return message.reply("📭 Belum ada folder/kategori file yang tersimpan.");
    }

    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle("📂 Daftar File yang Tersimpan")
      .setDescription("Berikut adalah daftar kategori dan file yang ada di dalamnya:")
      .setTimestamp();

    categories.forEach(cat => {
      const files = fs.readdirSync(path.join(SAVE_DIR, cat));
      const fileList = files.length > 0 
        ? files.map(f => `• ${f}`).join("\n") 
        : "_(kosong)_";

      embed.addFields({ name: `📁 ${cat}`, value: fileList, inline: false });
    });

    message.reply({ embeds: [embed] });
  }

  // ------------------- Command untuk open folder -------------------
  if (message.content.startsWith("!openfolder")) {
    const args = message.content.split(" ");
    let targetFolder = SAVE_DIR;

    // kalau user kasih kategori
    if (args[1]) {
      const category = args[1];
      const possibleFolder = path.join(SAVE_DIR, category);

      if (fs.existsSync(possibleFolder)) {
        targetFolder = possibleFolder;
      } else {
        return message.reply(`❌ Kategori \`${category}\` tidak ditemukan.`);
      }
    }

    // kirim path folder ke user
    message.reply(`📂 Folder ada di: \`${targetFolder}\``);

    // opsional: kirim file terakhir yang ada di folder
    const files = fs.readdirSync(targetFolder)
      .map(f => ({ name: f, time: fs.statSync(path.join(targetFolder, f)).mtime }))
      .sort((a, b) => b.time - a.time);

    if (files.length > 0) {
      const latestFile = path.join(targetFolder, files[0].name);
      message.channel.send({
        content: `📎 File terbaru dari \`${path.basename(targetFolder)}\`: **${files[0].name}**`,
        files: [latestFile]
      }).catch(err => {
        console.error("❌ Gagal kirim file:", err);
        message.reply("⚠️ File terlalu besar untuk dikirim via Discord.");
      });
    } else {
      message.reply("⚠️ Folder ini masih kosong.");
    }
  }

  // --- !cari <nama_file> ---
  if (message.content.startsWith("!cari")) {
    const query = message.content.replace("!cari", "").trim().toLowerCase();
    if (!query) {
      return message.reply("❌ Format salah! Gunakan: `!cari <nama_file>`");
    }

    let results = [];
    const categories = fs.readdirSync(SAVE_DIR, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);

    categories.forEach(cat => {
      const files = fs.readdirSync(path.join(SAVE_DIR, cat));
      files.forEach(f => {
        if (f.toLowerCase().includes(query)) {
          results.push({ category: cat, file: f });
        }
      });
    });

    if (results.length === 0) {
      return message.reply(`❌ Tidak ada file yang cocok dengan **${query}**`);
    }

    // Kalau hanya 1 hasil → langsung kirim
    if (results.length === 1) {
      const filePath = path.join(SAVE_DIR, results[0].category, results[0].file);
      return message.reply({
        content: `📥 File ditemukan di kategori **${results[0].category}**: **${results[0].file}**`,
        files: [filePath]
      });
    }

    // Kalau banyak hasil → tampilkan dropdown
    const embed = new EmbedBuilder()
      .setColor(0x3498db)
      .setTitle(`🔎 Hasil Pencarian: "${query}"`)
      .setDescription(
        results.map((r, i) => `**${i + 1}.** ${r.file} _(Kategori: ${r.category})_`).join("\n") +
        "\n\nPilih file yang ingin kamu download dari dropdown di bawah."
      );

    const selectMenu = new StringSelectMenuBuilder()
      .setCustomId("select_file")
      .setPlaceholder("Pilih file untuk didownload")
      .addOptions(
        results.map((r, i) => ({
          label: r.file.length > 50 ? r.file.substring(0, 47) + "..." : r.file,
          description: `Kategori: ${r.category}`,
          value: `${r.category}|||${r.file}`
        }))
      );

    const row = new ActionRowBuilder().addComponents(selectMenu);

    const replyMsg = await message.reply({ embeds: [embed], components: [row] });

    // Collector untuk handle dropdown
    const collector = replyMsg.createMessageComponentCollector({
      filter: i => i.user.id === message.author.id,
      time: 20000
    });

    collector.on("collect", async i => {
      const [cat, file] = i.values[0].split("|||");
      const filePath = path.join(SAVE_DIR, cat, file);

      await i.update({ content: `📥 Kamu memilih: **${file}**`, embeds: [], components: [] });
      await message.channel.send({ files: [filePath] });
      collector.stop("done");
    });

    collector.on("end", (collected, reason) => {
      if (reason !== "done") {
        replyMsg.edit({ content: "⌛ Waktu habis. Silakan ulangi perintah `!cari`.", embeds: [], components: [] });
      }
    });
  }

  if (message.content.startsWith("!hapusfile")) {
    const fileName = message.content.replace("!hapusfile", "").trim();
    if (!fileName) return message.reply("❌ Format salah! Gunakan: `!hapusfile <nama_file>`");

    let matches = [];
    const categories = fs.readdirSync(SAVE_DIR, { withFileTypes: true })
      .filter(dirent => dirent.isDirectory())
      .map(dirent => dirent.name);

    for (const cat of categories) {
      const files = fs.readdirSync(path.join(SAVE_DIR, cat));
      const foundFiles = files.filter(f => f.toLowerCase().startsWith(fileName.toLowerCase()));
      if (foundFiles.length > 0) {
        foundFiles.forEach(f => {
          matches.push({
            category: cat,
            path: path.join(SAVE_DIR, cat, f),
            name: f
          });
        });
      }
    }

    if (matches.length === 0) {
      return message.reply(`❌ File dengan nama **${fileName}** tidak ditemukan.`);
    }

    // Kalau hanya 1 file → langsung konfirmasi ya/tidak
    if (matches.length === 1) {
      const file = matches[0];
      const confirmMsg = await message.reply(
        `⚠️ Apakah kamu yakin ingin menghapus file **${file.name}** dari kategori **${file.category}**? (ya/tidak)`
      );

      const collector = message.channel.createMessageCollector({
        filter: m => m.author.id === message.author.id,
        time: 15000
      });

      collector.on("collect", m => {
        if (m.content.toLowerCase() === "ya") {
          fs.unlinkSync(file.path);
          message.reply(`✅ File **${file.name}** berhasil dihapus.`);
          collector.stop("done");
        } else if (m.content.toLowerCase() === "tidak") {
          message.reply("❌ Penghapusan file dibatalkan.");
          collector.stop("cancel");
        }
      });

      return;
    }

    // Kalau ada lebih dari 1 file → kasih pilihan pakai reaction
    let listMsg = matches.map((f, i) => `${i + 1}. **${f.name}** (📂 ${f.category})`).join("\n");
    const reply = await message.reply(
      `📂 Ditemukan beberapa file dengan nama mirip:\n\n${listMsg}\n\n` +
      `Silakan pilih file yang ingin dihapus dengan react angka.`
    );

    // Emoji angka 1️⃣ - 9️⃣
    const numberEmojis = ["1️⃣","2️⃣","3️⃣","4️⃣","5️⃣","6️⃣","7️⃣","8️⃣","9️⃣"];
    const available = matches.length > 9 ? 9 : matches.length;

    for (let i = 0; i < available; i++) {
      await reply.react(numberEmojis[i]);
    }

    const filter = (reaction, user) =>
      numberEmojis.includes(reaction.emoji.name) && user.id === message.author.id;

    const collector = reply.createReactionCollector({ filter, time: 15000, max: 1 });

    collector.on("collect", async (reaction, user) => {
      const choice = numberEmojis.indexOf(reaction.emoji.name);
      const selected = matches[choice];

      // Konfirmasi terakhir dengan ✅ ❌
      const confirmMsg = await message.reply(
        `⚠️ Apakah kamu yakin ingin menghapus file **${selected.name}** dari kategori **${selected.category}**?`
      );
      await confirmMsg.react("✅");
      await confirmMsg.react("❌");

      const confirmFilter = (r, u) => ["✅","❌"].includes(r.emoji.name) && u.id === message.author.id;
      const confirmCollector = confirmMsg.createReactionCollector({ filter: confirmFilter, time: 15000, max: 1 });

      confirmCollector.on("collect", r => {
        if (r.emoji.name === "✅") {
          fs.unlinkSync(selected.path);
          message.reply(`✅ File **${selected.name}** berhasil dihapus.`);
        } else {
          message.reply("❌ Penghapusan file dibatalkan.");
        }
      });
    });

    collector.on("end", c => {
      if (c.size === 0) {
        message.reply("⌛ Waktu habis, file tidak dipilih.");
      }
    });
  }

  // Jika bot ditag
  if (message.mentions.has(client.user)) {
    // Respon random biar lebih natural
    const replies = [
      `📌 Hai ${message.author}!! ada yang bisa aku bantu? coba ketik \`!help\` untuk lihat semua perintah.`,
    ];
    const reply = replies[Math.floor(Math.random() * replies.length)];
    return message.reply(reply);
  }

  const args = message.content.split(" ");

  // --- !tambahtugas ---
  if (message.content.startsWith("!tambahtugas")) {
    const input = message.content.replace("!tambahtugas", "").trim();
    const parts = input.split("|").map(p => p.trim());

    if (parts.length < 3) {
      return message.reply("❌ Format salah! Gunakan: `!tambahtugas <judul> | <deskripsi> | <deadline YYYY-MM-DD HH:MM>`");
    }

    const [title, description, deadline] = parts;

    const sql = "INSERT INTO tasks (user_id, username, title, description, deadline) VALUES (?, ?, ?, ?, ?)";
    db.query(sql, [message.author.id, message.author.username, title, description, deadline], (err) => {
      if (err) {
        console.error(err);
        return message.reply("❌ Gagal menambahkan tugas.");
      }
      message.reply(`✅ Tugas **${title}** berhasil ditambahkan dengan deadline **${deadline}**`);
    });
  }

  // --- !lihattugas ---
  if (message.content === "!lihattugas") {
    const sql = "SELECT id, title, status, deadline, description FROM tasks WHERE user_id = ? ORDER BY deadline ASC";
    db.query(sql, [message.author.id], (err, results) => {
      if (err) return message.reply("❌ Gagal mengambil data tugas.");
      if (results.length === 0) return message.reply("📭 Kamu belum punya tugas.");

      const list = results.map((t, i) => {
        const deadline = new Date(t.deadline).toLocaleString("id-ID", {
          day: "2-digit",
          month: "2-digit",
          year: "numeric",
          hour: "2-digit",
          minute: "2-digit"
        });

        return `**${i + 1}. ${t.title}** [ID: ${t.id}]
  ${t.status === "pending" ? "⏳ Belum" : "✅ Selesai"}
  📝 ${t.description || "-"}
  📅 Deadline: ${deadline}`;
      }).join("\n\n"); // <- spasi antar tugas

      const embed = new EmbedBuilder()
        .setColor(0x00aaff)
        .setTitle(`📝 Daftar Tugas (${message.author.username})`)
        .setDescription(list)
        .setTimestamp();

      message.reply({ embeds: [embed] });
    });
  }

  // --- !selesai <id> ---
  if (message.content.startsWith("!selesai")) {
    const id = message.content.split(" ")[1];
    if (!id) return message.reply("❌ Gunakan: `!tugasselesai <id>`");

    const sql = "UPDATE tasks SET status='done' WHERE id=? AND user_id=?";
    db.query(sql, [id, message.author.id], (err, result) => {
      if (err || result.affectedRows === 0) return message.reply("❌ Gagal update tugas.");
      message.reply(`✅ Tugas dengan ID **${id}** ditandai selesai.`);
    });
  }

  // --- !hapustugas <id1> <id2> ... ---
  if (message.content.startsWith("!hapustugas")) {
    const args = message.content.split(" ").slice(1);
    if (args.length === 0) return message.reply("❌ Gunakan: `!hapustugas <id1> <id2> ...`");

    const ids = args.filter((id) => !isNaN(id));
    if (ids.length === 0) return message.reply("❌ ID tidak valid.");

    message.reply(`⚠️ Kamu yakin ingin menghapus tugas dengan ID: ${ids.join(", ")}? (ketik: **ya** / **tidak**)`);

    // Buat collector untuk tunggu jawaban user
    const filter = (m) => m.author.id === message.author.id && ["ya", "tidak"].includes(m.content.toLowerCase());
    const collector = message.channel.createMessageCollector({ filter, time: 60000, max: 1 });//timout semenit kalo gaada respon user

    collector.on("collect", (m) => {
      if (m.content.toLowerCase() === "ya") {
        const sql = `DELETE FROM tasks WHERE id IN (${ids.map(() => "?").join(",")}) AND user_id=?`;
        db.query(sql, [...ids, message.author.id], (err, result) => {
          if (err) {
            console.error(err);
            return message.reply("❌ Terjadi kesalahan saat menghapus tugas.");
          }
          if (result.affectedRows === 0) return message.reply("⚠️ Tidak ada tugas yang dihapus. Periksa ID kamu.");

          message.reply(`🗑️ Berhasil menghapus **${result.affectedRows}** tugas dengan ID: ${ids.join(", ")}`);
        });
      } else {
        message.reply("❎ Penghapusan tugas dibatalkan.");
      }
    });

    collector.on("end", (collected) => {
      if (collected.size === 0) {
        message.reply("⌛ Waktu habis. Penghapusan dibatalkan.");
      }
    });
  }

  // --- !editjadwal ---
  if (message.content.startsWith("!editjadwal")) {
    const args = message.content.split(" ");

    if (args.length < 6) {
      return message.reply("❌ Format salah! Gunakan: `!editjadwal <id> <mata_kuliah> <dosen> <jam_mulai> <jam_selesai>`");
    }

    const id = parseInt(args[1]);
    const course = args[2];
    const lecturer = args[3];
    const start_time = args[4];
    const end_time = args[5];

    if (isNaN(id)) {
      return message.reply("❌ ID jadwal harus berupa angka!");
    }

    // Kirim konfirmasi dulu
    message.reply(
      `⚠️ Kamu yakin ingin mengedit jadwal dengan ID **${id}**?\n\n` +
      `📚 Mata Kuliah: ${course}\n👨‍🏫 Dosen: ${lecturer}\n⏰ Jam: ${start_time} - ${end_time}\n\n` +
      `Ketik: **ya** untuk konfirmasi, **tidak** untuk batal.`
    );

    // Tunggu respon user
    const filter = (m) => m.author.id === message.author.id && ["ya", "tidak"].includes(m.content.toLowerCase());
    const collector = message.channel.createMessageCollector({ filter, time: 60000, max: 1 });//timout semenit kalo gaada respon user

    collector.on("collect", (m) => {
      if (m.content.toLowerCase() === "ya") {
        const sql = "UPDATE schedule SET course=?, lecturer=?, start_time=?, end_time=? WHERE id=?";
        db.query(sql, [course, lecturer, start_time, end_time, id], (err, result) => {
          if (err) {
            console.error(err);
            return message.reply("❌ Gagal mengupdate jadwal.");
          }

          if (result.affectedRows === 0) {
            return message.reply(`❌ Jadwal dengan ID **${id}** tidak ditemukan.`);
          }

          const embed = new EmbedBuilder()
            .setColor(0x00ff99)
            .setTitle("✏️ Jadwal Diedit")
            .setDescription(
              `✅ Jadwal dengan ID **${id}** berhasil diperbarui!\n\n` +
              `📚 Mata Kuliah: ${course}\n👨‍🏫 Dosen: ${lecturer}\n⏰ Jam: ${start_time} - ${end_time}`
            )
            .setTimestamp();

          message.reply({ embeds: [embed] });
        });
      } else {
        message.reply("❎ Perubahan jadwal dibatalkan.");
      }
    });

    collector.on("end", (collected) => {
      if (collected.size === 0) {
        message.reply("⌛ Waktu habis. Perubahan dibatalkan.");
      }
    });
  }

  // --- !tambahjadwal ---
  if (args[0] === "!tambahjadwal") {
    const [cmd, day, course, lecturer, start_time, end_time] = args;
    if (!day || !course || !lecturer || !start_time || !end_time) {
      return message.reply(
        "❌ Format salah! Gunakan: !tambahjadwal <hari> <mata kuliah> <dosen> <jam mulai> <jam selesai>"
      );
    }

    // Validasi format jam
    if (
      !/^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/.test(start_time) ||
      !/^([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/.test(end_time)
    ) {
      return message.reply(
        "❌ Format jam salah! Gunakan HH:MM atau HH:MM:SS (24 jam)."
      );
    }

    const sql =
      "INSERT INTO schedule (day, course, lecturer, start_time, end_time) VALUES (?, ?, ?, ?, ?)";
    db.query(sql, [day, course, lecturer, start_time, end_time], (err) => {
      if (err) {
        console.error(err);
        message.reply("❌ Gagal menambahkan jadwal.");
      } else {
        message.reply(
          `✅ Jadwal ${course} berhasil ditambahkan pada hari ${day}`
        );
      }
    });
  }

  // --- !lihatjadwalall ---
  if (args[0] === "!lihatjadwalall") {
    const sql =
      "SELECT day, course, lecturer, start_time, end_time FROM schedule ORDER BY FIELD(day,'Senin','Selasa','Rabu','Kamis','Jumat','Sabtu'), start_time ASC";
    db.query(sql, (err, results) => {
      if (err) return message.reply("❌ Gagal mengambil jadwal.");
      if (results.length === 0)
        return message.reply("📭 Tidak ada jadwal sama sekali.");

      const embed = new EmbedBuilder()
        .setColor(0x00ff99)
        .setTitle("📅 Semua Jadwal Kuliah")
        .setDescription(
          results
            .map(
              (r) =>
                `${r.day} | ${r.course} | ${r.lecturer} | ${r.start_time}-${r.end_time}`
            )
            .join("\n")
        )
        .setTimestamp();

      message.reply({ embeds: [embed] });
    });
  }

  // --- !resetschedule ---
  if (args[0] === "!resetschedule") {
    message.reply(
      "⚠️ Kamu yakin ingin menghapus **semua jadwal**? (ketik: **ya** / **tidak**)"
    );

    const filter = (m) => m.author.id === message.author.id && ["ya", "tidak"].includes(m.content.toLowerCase());
    const collector = message.channel.createMessageCollector({ filter, time: 60000, max: 1 });//timout semenit kalo gaada respon user

    collector.on("collect", (m) => {
      if (m.content.toLowerCase() === "ya") {
        const sql = "DELETE FROM schedule";
        db.query(sql, (err) => {
          if (err) {
            console.error(err);
            return message.reply("❌ Gagal mereset jadwal.");
          }
          message.reply("✅ Semua jadwal berhasil direset.");
        });
      } else {
        message.reply("❎ Reset jadwal dibatalkan.");
      }
    });

    collector.on("end", (collected) => {
      if (collected.size === 0) {
        message.reply("⌛ Waktu habis. Reset jadwal dibatalkan.");
      }
    });
  }

  // --- !lihatjadwal (dropdown interaktif) ---
  if (args[0] === "!lihatjadwal") {
    const days = DAYS.slice(1); // Senin-Sabtu
    const row = new ActionRowBuilder().addComponents(
      new StringSelectMenuBuilder()
        .setCustomId("select_day")
        .setPlaceholder("Pilih hari untuk melihat jadwal")
        .addOptions(days.map((d) => ({ label: d, value: d })))
    );
    message.reply({ content: "📌 Pilih hari:", components: [row] });
  }

  // --- !help ---
  if (args[0] === "!help" || args[0] === "/help") {
    const embed = new EmbedBuilder()
      .setColor(0xffcc00)
      .setTitle("📌 Daftar Command Bot Jadwal Kuliah")
      .addFields(
  { name: "⚙️ Sistem & Debug", value: "──────────" },
  { name: "!debug", value: "Debugging bot (cek waktu & target user)." },
  { name: "!shutdown", value: "Nonaktifkan bot." },

  { name: "\u200B", value: "\u200B" }, // separator kosong

  { name: "📝 Manajemen Tugas", value: "──────────" },
  {
    name: "!tambahtugas <judul> | <deskripsi> | <deadline YYYY-MM-DD HH:MM>",
    value: "Tambah tugas baru.\nContoh: `!tambahtugas Statistika|Mencari data absolut|2025-10-15 23:00`",
  },
  { name: "!lihattugas", value: "Lihat seluruh tugas." },
  { name: "!selesai <id>", value: "Tandai tugas selesai.\nContoh: `!selesai 3`" },
  { name: "!hapustugas <id>", value: "Hapus tugas.\nContoh: `!hapustugas 3`" },

  { name: "\u200B", value: "\u200B" }, // separator kosong

  { name: "📅 Manajemen Jadwal", value: "──────────" },
  { name: "!lihatjadwal", value: "Tampilkan jadwal interaktif untuk memilih hari melalui dropdown." },
  { name: "!lihatjadwalall", value: "Lihat seluruh jadwal dari Senin sampai Sabtu." },
  {
    name: "!tambahjadwal <hari> <mata kuliah> <dosen> <jam mulai> <jam selesai>",
    value: "Tambah jadwal baru.\nContoh: `!tambahjadwal Senin Matematika Dr.Andi 08:00 09:30`",
  },
  {
    name: "!editjadwal <id> <mata kuliah> <dosen> <jam_mulai> <jam_selesai>",
    value: "Edit jadwal berdasarkan ID.\nContoh: `!editjadwal 1 Fisika Dr.Budi 10:00 11:30`",
  },
  { name: "!resetschedule", value: "Hapus semua jadwal kuliah yang tersimpan." },

  { name: "\u200B", value: "\u200B" }, // separator kosong

  { name: "📂 Manajemen File", value: "──────────" },
  { name: "!lihatfile", value: "Tampilkan daftar file yang sudah tersimpan di PC." },
  { name: "!download <nama_file>", value: "Mendownload file yang sudah tersimpan di PC." },
  { 
    name: "!openfolder [kategori]", 
    value: "Tampilkan path folder & file terbaru.\nKategori yang tersedia:\n- `Documents`\n- `Images`\n- `Archives`\n- `Others`\n\nContoh: `!openfolder Images`"
  },
  { name: "!cari <nama_file>", value: "Cari file berdasarkan nama.\nContoh: `!cari laporan`" },
  { name: "!hapusfile <nama_file>", value: "Hapus file berdasarkan nama.\nContoh: `!hapusfile laporan.pdf`" },
)

      .setFooter({ text: "Bot Jadwal Kuliah" })
      .setTimestamp();

    message.reply({ embeds: [embed] });
  }
});

// ------------------- Event Dropdown -------------------
client.on("interactionCreate", async (interaction) => {
  if (!interaction.isStringSelectMenu()) return;

  if (interaction.customId === "select_day") {
    const day = interaction.values[0];

    const sql =
      "SELECT id, course, lecturer, start_time, end_time FROM schedule WHERE day=? ORDER BY start_time ASC";
    db.query(sql, [day], (err, results) => {
      if (err) {
        console.error(err);
        return interaction.reply({
          content: "❌ Gagal mengambil jadwal.",
          ephemeral: true,
        });
      }

      if (results.length === 0) {
        return interaction.reply({
          content: `📭 Tidak ada jadwal pada hari **${day}**.`,
          ephemeral: true,
        });
      }

      const desc = results
        .map(
          (r, i) =>
            `**${i + 1}. [ID: ${r.id}]** 📚 ${r.course} | 👨‍🏫 ${r.lecturer} | ⏰ ${r.start_time} - ${r.end_time}`
        )
        .join("\n");

      const embed = new EmbedBuilder()
        .setColor(0x0099ff)
        .setTitle(`📅 Jadwal Kuliah Hari ${day}`)
        .setDescription(desc)
        .setTimestamp();

      interaction.reply({ embeds: [embed], ephemeral: false });
    });
  }
});

// ------------------- Reminder DM Sehari Sebelumnya -------------------
async function checkReminder() {
  const now = new Date();
  if (now.getHours() !== 19 || now.getMinutes() !== 0) return; // hanya jam 19:00

  const todayIndex = now.getDay();
  const tomorrowIndex = (todayIndex + 1) % 7;
  const tomorrow = DAYS[tomorrowIndex];

  const sql =
    "SELECT course, lecturer, start_time, end_time FROM schedule WHERE day=? ORDER BY start_time ASC";
  db.query(sql, [tomorrow], async (err, results) => {
    if (err) return console.error(err);
    if (results.length === 0) return;

    // Pisahkan jadwal berdasarkan waktu
    const pagi = [];
    const siang = [];
    const sore = [];

    results.forEach((r) => {
      const hour = parseInt(r.start_time.split(":")[0]);
      if (hour >= 5 && hour < 12) pagi.push(r);
      else if (hour >= 12 && hour < 17) siang.push(r);
      else sore.push(r);
    });

    // Warna embed per hari
    const colors = {
      Senin: 0x00ff00,
      Selasa: 0x0000ff,
      Rabu: 0xff9900,
      Kamis: 0xff00ff,
      Jumat: 0xff0000,
      Sabtu: 0x00ffff,
    };
    const embedColor = colors[tomorrow] || 0x0099ff;

    const embed = new EmbedBuilder()
      .setColor(embedColor)
      .setTitle(`📌 Reminder Jadwal Kuliah Hari ${tomorrow}`)
      .setTimestamp();

    // Fungsi bantu bikin section embed
    function formatSection(title, arr) {
      if (arr.length === 0) return null;
      return {
        name: title,
        value: arr
          .map(
            (r, i) =>
              `${i + 1}.📚 ${r.course} |👨‍🏫 ${r.lecturer} | ⏰ ${r.start_time}-${
                r.end_time
              }`
          )
          .join("\n"),
      };
    }

    const fields = [
      formatSection("🌅 Pagi", pagi),
      formatSection("🌞 Siang", siang),
      formatSection("🌇 Sore/Malam", sore),
    ].filter((f) => f !== null);
    embed.addFields(fields);

    try {
      const user = await client.users.fetch(process.env.MY_DISCORD_ID);
      user.send({ embeds: [embed] });
    } catch (e) {
      console.error("❌ Gagal mengirim DM reminder:", e.message);
    }
  });
}

setInterval(checkReminder, 60 * 1000); // cek setiap menit

client.login(process.env.DISCORD_TOKEN);
