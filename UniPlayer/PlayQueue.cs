using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Linq;

namespace UniPlayer
{
    public enum RepeatMode { Off, All, One }

    // What plays next: the current playlist in order or shuffled, with repeat.
    public class PlayQueue
    {
        private List<Song> _songs = new();
        private List<int> _order = new();
        private int _pos = -1;
        private readonly Random _rng;

        public bool Shuffle { get; private set; }
        public RepeatMode Repeat { get; set; }

        public PlayQueue(Random? rng = null) => _rng = rng ?? new Random();

        public Song? Current => _pos >= 0 && _pos < _order.Count ? _songs[_order[_pos]] : null;

        public void Load(List<Song> songs, int startIndex)
        {
            _songs = songs;
            BuildOrder(startIndex);
        }

        public void SetShuffle(bool on)
        {
            Shuffle = on;
            if (Current != null) BuildOrder(_order[_pos]);
        }

        /// <summary>auto: the song ended by itself (Repeat One replays it). Null means stop.</summary>
        public Song? Next(bool auto)
        {
            if (_order.Count == 0) return null;
            if (auto && Repeat == RepeatMode.One) return Current;

            if (_pos + 1 < _order.Count) { _pos++; return Current; }
            if (Repeat == RepeatMode.Off) return null;

            if (Shuffle) BuildOrder(_order[_rng.Next(_order.Count)]); // fresh shuffle for the next round
            else _pos = 0;
            return Current;
        }

        public Song? Previous()
        {
            if (_order.Count == 0) return null;
            if (_pos > 0) _pos--;
            else if (Repeat == RepeatMode.All) _pos = _order.Count - 1;
            return Current;
        }

        // The current song stays first; with shuffle the rest follow in random order.
        private void BuildOrder(int first)
        {
            var rest = Enumerable.Range(0, _songs.Count).Where(i => i != first).ToList();
            if (Shuffle) rest = rest.OrderBy(_ => _rng.Next()).ToList();
            _order = _songs.Count == 0 ? new() : rest.Prepend(first).ToList();
            _pos = _order.Count == 0 ? -1 : 0;
        }

        [Conditional("DEBUG")]
        public static void SelfCheck()
        {
            var s = Enumerable.Range(1, 3).Select(i => new Song($"{i}", $"{i}", "", TimeSpan.Zero)).ToList();
            var q = new PlayQueue(new Random(1));

            q.Load(s, 1);
            Debug.Assert(q.Current!.Path == "2");
            Debug.Assert(q.Next(false)!.Path == "1" && q.Next(false)!.Path == "3");
            Debug.Assert(q.Next(true) == null, "Repeat off stops at the end");
            Debug.Assert(q.Previous()!.Path == "1");

            q.Repeat = RepeatMode.One;
            Debug.Assert(q.Next(true)!.Path == "1", "Repeat one replays when the song ends");
            Debug.Assert(q.Next(false)!.Path == "3", "...but Next still skips");

            q.Repeat = RepeatMode.All;
            Debug.Assert(q.Next(false)!.Path == "2", "Repeat all wraps around");

            q.SetShuffle(true);
            var seen = new HashSet<string> { q.Current!.Path };
            for (int i = 0; i < 2; i++) seen.Add(q.Next(false)!.Path);
            Debug.Assert(seen.Count == 3, "Shuffle plays every song once per round");
        }
    }
}
